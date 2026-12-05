// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// SaucerSwap V1 router (Uniswap V2 fork). On Hedera, native HBAR amounts inside contracts are tinybars (8 dp).
interface ISaucerRouter {
    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
        returns (uint256[] memory amounts);
    function swapExactTokensForETH(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory);
}

interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// HIP-719: an account associates an HTS token by calling associate() on the token's address.
interface IHRC719 {
    function associate() external returns (int256 responseCode);
}

/// @title GuardedVault
/// @notice Holds a user's HBAR and USDC. An AI agent may only swap between them through SaucerSwap,
/// within hard limits only the owner can change. The agent can never move funds out.
/// Native HBAR is identified by address(0).
contract GuardedVault {
    address public constant HBAR = address(0);
    int256 private constant HTS_SUCCESS = 22;
    uint256 private constant DEADLINE_SECONDS = 300;

    address public immutable owner;
    address public immutable agent;
    ISaucerRouter public immutable router;
    address public immutable whbar; // WHBAR token, used in router paths
    address public immutable usdc;

    bool public paused;
    /// Hard slippage cap: minOut must be at least the on-chain quote minus this many basis points.
    uint16 public maxSlippageBps;
    mapping(address token => bool) public allowlist;
    mapping(address token => uint256) public maxTradeIn;
    mapping(address token => uint256) public dailyCapIn;
    mapping(address token => uint256) private spent;
    mapping(address token => uint256) private spentDay;

    event GuardedSwap(
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint8 riskLevel,
        bytes32 reasonCode
    );
    event LimitsSet(address indexed token, uint256 maxTrade, uint256 dailyCap);
    event Paused(bool paused);
    event Withdrawn(address indexed token, uint256 amount, address to);

    error NotOwner();
    error NotAgent();
    error IsPaused();
    error NotAllowed(address token);
    error OverMaxTrade(uint256 amountIn, uint256 maxTrade);
    error OverDailyCap(uint256 wouldSpend, uint256 dailyCap);
    error SlippageTooLoose(uint256 minOut, uint256 floor);
    error AssociationFailed(int256 code);
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address owner_,
        address agent_,
        address router_,
        address whbar_,
        address usdc_,
        uint256[4] memory limits, // [maxTradeHbar, dailyCapHbar, maxTradeUsdc, dailyCapUsdc]
        uint16 maxSlippageBps_
    ) {
        owner = owner_;
        agent = agent_;
        router = ISaucerRouter(router_);
        whbar = whbar_;
        usdc = usdc_;
        maxSlippageBps = maxSlippageBps_;
        allowlist[HBAR] = true;
        allowlist[usdc_] = true;
        _setLimits(HBAR, limits[0], limits[1]);
        _setLimits(usdc_, limits[2], limits[3]);
    }

    receive() external payable {}

    /// The vault must associate USDC before it can hold it. Separate from the constructor so HTS calls
    /// never run during deployment; the factory calls it right after creating the vault.
    function associateUsdc() external {
        int256 code = IHRC719(usdc).associate();
        if (code != HTS_SUCCESS) revert AssociationFailed(code);
    }

    /// @notice The only thing the agent can do. riskLevel and reasonCode come from the MCP and are
    /// recorded for the audit trail only; they are not trusted for any check.
    function swap(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minOut,
        uint8 riskLevel,
        bytes32 reasonCode
    ) external returns (uint256 amountOut) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert IsPaused();
        if (!allowlist[tokenIn] || !allowlist[tokenOut] || tokenIn == tokenOut) revert NotAllowed(tokenIn == tokenOut ? tokenOut : (!allowlist[tokenIn] ? tokenIn : tokenOut));
        if (amountIn > maxTradeIn[tokenIn]) revert OverMaxTrade(amountIn, maxTradeIn[tokenIn]);

        uint256 today = block.timestamp / 1 days;
        uint256 already = spentDay[tokenIn] == today ? spent[tokenIn] : 0;
        if (already + amountIn > dailyCapIn[tokenIn]) revert OverDailyCap(already + amountIn, dailyCapIn[tokenIn]);
        spent[tokenIn] = already + amountIn;
        spentDay[tokenIn] = today;

        address[] memory path = new address[](2);
        path[0] = tokenIn == HBAR ? whbar : tokenIn;
        path[1] = tokenOut == HBAR ? whbar : tokenOut;

        uint256[] memory quoted = router.getAmountsOut(amountIn, path);
        uint256 floor = (quoted[1] * (10_000 - maxSlippageBps)) / 10_000;
        if (minOut < floor) revert SlippageTooLoose(minOut, floor);

        uint256 deadline = block.timestamp + DEADLINE_SECONDS;
        uint256[] memory amounts;
        if (tokenIn == HBAR) {
            amounts = router.swapExactETHForTokens{value: amountIn}(minOut, path, address(this), deadline);
        } else {
            IERC20(tokenIn).approve(address(router), amountIn);
            amounts = router.swapExactTokensForETH(amountIn, minOut, path, address(this), deadline);
        }
        amountOut = amounts[amounts.length - 1];
        emit GuardedSwap(tokenIn, tokenOut, amountIn, amountOut, riskLevel, reasonCode);
    }

    /// Amount of `token` swapped away today (UTC day).
    function spentToday(address token) external view returns (uint256) {
        return spentDay[token] == block.timestamp / 1 days ? spent[token] : 0;
    }

    // ---- owner only

    function setLimits(address token, uint256 maxTrade, uint256 dailyCap) external onlyOwner {
        _setLimits(token, maxTrade, dailyCap);
    }

    function setMaxSlippageBps(uint16 bps) external onlyOwner {
        maxSlippageBps = bps;
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(true);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Paused(false);
    }

    function withdraw(address token, uint256 amount, address to) external onlyOwner {
        if (token == HBAR) {
            (bool ok,) = payable(to).call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else if (!IERC20(token).transfer(to, amount)) {
            revert TransferFailed();
        }
        emit Withdrawn(token, amount, to);
    }

    function _setLimits(address token, uint256 maxTrade, uint256 dailyCap) private {
        maxTradeIn[token] = maxTrade;
        dailyCapIn[token] = dailyCap;
        emit LimitsSet(token, maxTrade, dailyCap);
    }
}
