// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {JobEscrow} from "./JobEscrow.sol";

interface IERC20Output {
    function balanceOf(address holder) external view returns (uint256);
    function transfer(address recipient, uint256 amount) external returns (bool);
}

/// @notice Limits are in native contract units (tinybars on Hedera, wei on Sepolia).
contract PolicyWallet {
    address public immutable owner;
    address public immutable agentKey;
    uint256 public dailyCap;
    uint256 public perTxMax;
    uint64 public expiry;
    uint64 public windowStart;
    uint256 public spent;
    bool public revoked;

    mapping(address => bool) public allowed;
    address[] private allowlist;
    bytes32 public approvedSwap;
    bool private locked;

    event SpendExecuted(address indexed token, address indexed to, uint256 amount);
    event SpendBlocked(address indexed token, address indexed to, uint256 amount, string reason);
    event PolicyUpdated(uint256 dailyCap, uint256 perTxMax, uint64 expiry);
    event Revoked();
    event SwapApproved(
        address indexed router, address indexed tokenOut, uint256 amount, uint256 minOut, bytes32 calldataHash
    );

    error Unauthorized();
    error InvalidPolicy();
    error CallFailed();
    error ReentrantCall();

    constructor(
        address owner_,
        address agentKey_,
        uint256 cap,
        uint256 perTx,
        uint64 expiresAt,
        address[] memory recipients
    ) {
        if (owner_ == address(0) || agentKey_ == address(0) || owner_ == agentKey_) {
            revert InvalidPolicy();
        }
        owner = owner_;
        agentKey = agentKey_;
        _setPolicy(cap, perTx, expiresAt, recipients);
    }

    receive() external payable {}

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agentKey) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (locked) revert ReentrantCall();
        locked = true;
        _;
        locked = false;
    }

    function getAllowlist() external view returns (address[] memory) {
        return allowlist;
    }

    function setPolicy(uint256 cap, uint256 perTx, uint64 expiresAt, address[] calldata recipients)
        external
        onlyOwner
        nonReentrant
    {
        _setPolicy(cap, perTx, expiresAt, recipients);
    }

    function _setPolicy(uint256 cap, uint256 perTx, uint64 expiresAt, address[] memory recipients) private {
        if (revoked || perTx > cap || expiresAt <= block.timestamp) revert InvalidPolicy();
        for (uint256 i; i < allowlist.length; ++i) {
            delete allowed[allowlist[i]];
        }
        delete allowlist;
        for (uint256 i; i < recipients.length; ++i) {
            address recipient = recipients[i];
            if (recipient == address(0) || allowed[recipient]) revert InvalidPolicy();
            allowed[recipient] = true;
            allowlist.push(recipient);
        }
        dailyCap = cap;
        perTxMax = perTx;
        expiry = expiresAt;
        delete approvedSwap;
        emit PolicyUpdated(cap, perTx, expiresAt);
    }

    function revoke() external onlyOwner nonReentrant {
        revoked = true;
        delete approvedSwap;
        emit Revoked();
    }

    function _withinPolicy(address to, uint256 amount) private view returns (string memory) {
        if (revoked) return "REVOKED";
        if (block.timestamp >= expiry) return "EXPIRED";
        if (!allowed[to]) return "NOT_ALLOWLISTED";
        if (amount == 0) return "ZERO_AMOUNT";
        if (amount > perTxMax) return "PER_TX_MAX";
        uint256 used = block.timestamp >= uint256(windowStart) + 1 days ? 0 : spent;
        // A policy update can lower the cap below the amount already spent.
        if (used >= dailyCap || amount > dailyCap - used) return "DAILY_CAP";
        if (amount > address(this).balance) return "INSUFFICIENT_BALANCE";
        return "";
    }

    function _block(address token, address to, uint256 amount, string memory reason) private returns (bool) {
        emit SpendBlocked(token, to, amount, reason);
        return false;
    }

    function _record(address to, uint256 amount) private returns (bool) {
        if (spent == 0 || block.timestamp >= uint256(windowStart) + 1 days) {
            spent = 0;
            windowStart = uint64(block.timestamp);
        }
        spent += amount;
        emit SpendExecuted(address(0), to, amount);
        return true;
    }

    function tryExecute(address token, address to, uint256 amount) external onlyAgent nonReentrant returns (bool) {
        if (token != address(0)) return _block(token, to, amount, "UNSUPPORTED_ASSET");
        string memory reason = _withinPolicy(to, amount);
        if (bytes(reason).length != 0) return _block(token, to, amount, reason);
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) return _block(token, to, amount, "TRANSFER_FAILED");
        return _record(to, amount);
    }

    function tryCreateJob(
        address escrow,
        address worker,
        uint256 amount,
        bytes32 criteriaHash,
        uint64 deadline,
        address verifier,
        uint16 bondBps
    ) external onlyAgent nonReentrant returns (bool) {
        string memory reason = _withinPolicy(escrow, amount);
        if (bytes(reason).length != 0) return _block(address(0), escrow, amount, reason);
        if (!allowed[worker]) return _block(address(0), worker, amount, "NOT_ALLOWLISTED");
        if (escrow.code.length == 0) return _block(address(0), escrow, amount, "INVALID_ESCROW");
        try JobEscrow(escrow).createJob{value: amount}(
            worker, address(0), amount, criteriaHash, deadline, verifier, bondBps
        ) returns (
            uint256
        ) {
            return _record(escrow, amount);
        } catch {
            return _block(address(0), escrow, amount, "JOB_FAILED");
        }
    }

    /// @notice Bind a single router payload to one asset, input amount and minimum wallet output.
    function approveSwap(address router, address tokenOut, uint256 amount, uint256 minOut, bytes32 calldataHash)
        external
        onlyOwner
        nonReentrant
    {
        if (
            revoked || !allowed[router] || !allowed[tokenOut] || router == tokenOut || router.code.length == 0
                || tokenOut.code.length == 0 || amount == 0 || minOut == 0
        ) {
            revert InvalidPolicy();
        }
        approvedSwap = keccak256(abi.encode(router, tokenOut, amount, minOut, calldataHash));
        emit SwapApproved(router, tokenOut, amount, minOut, calldataHash);
    }

    function trySwap(address router, address tokenOut, uint256 amount, uint256 minOut, bytes calldata data)
        external
        onlyAgent
        nonReentrant
        returns (bool)
    {
        string memory reason = _withinPolicy(router, amount);
        if (bytes(reason).length != 0) return _block(address(0), router, amount, reason);
        if (!allowed[tokenOut]) return _block(address(0), tokenOut, amount, "NOT_ALLOWLISTED");
        bytes32 commitment = keccak256(abi.encode(router, tokenOut, amount, minOut, keccak256(data)));
        if (commitment != approvedSwap) return _block(address(0), router, amount, "QUOTE_NOT_APPROVED");

        // The inner frame rolls back the router call if its actual token output misses the quote.
        try this.executeApprovedSwap(router, tokenOut, amount, minOut, data) {
            delete approvedSwap;
            return _record(router, amount);
        } catch {
            return _block(address(0), router, amount, "SWAP_FAILED");
        }
    }

    function executeApprovedSwap(address router, address tokenOut, uint256 amount, uint256 minOut, bytes calldata data)
        external
    {
        if (msg.sender != address(this)) revert Unauthorized();
        if (
            data.length < 4
                || (bytes4(data[:4]) != bytes4(keccak256("execute(bytes,bytes[],uint256)"))
                    && bytes4(data[:4]) != bytes4(keccak256("execute(bytes,bytes[])")))
        ) revert CallFailed();
        uint256 beforeBalance = IERC20Output(tokenOut).balanceOf(address(this));
        (bool ok,) = router.call{value: amount}(data);
        if (!ok || IERC20Output(tokenOut).balanceOf(address(this)) - beforeBalance < minOut) revert CallFailed();
    }

    function withdrawNative(uint256 amount) external onlyOwner nonReentrant {
        (bool ok,) = payable(owner).call{value: amount}("");
        if (!ok) revert CallFailed();
    }

    function withdrawToken(address token, uint256 amount) external onlyOwner nonReentrant {
        if (token.code.length == 0) revert CallFailed();
        (bool ok, bytes memory result) = token.call(abi.encodeCall(IERC20Output.transfer, (owner, amount)));
        if (!ok || (result.length != 0 && !abi.decode(result, (bool)))) revert CallFailed();
    }
}

contract PolicyWalletFactory {
    mapping(address => mapping(address => address)) public walletOf;
    event WalletCreated(address indexed owner, address indexed agentKey, address wallet);
    error Unauthorized();
    error AlreadyExists();

    function createWallet(
        address owner,
        address agentKey,
        uint256 dailyCap,
        uint256 perTxMax,
        uint64 expiry,
        address[] calldata allowlist
    ) external returns (address wallet) {
        if (msg.sender != owner) revert Unauthorized();
        if (walletOf[owner][agentKey] != address(0)) revert AlreadyExists();
        wallet = address(new PolicyWallet(owner, agentKey, dailyCap, perTxMax, expiry, allowlist));
        walletOf[owner][agentKey] = wallet;
        emit WalletCreated(owner, agentKey, wallet);
    }
}
