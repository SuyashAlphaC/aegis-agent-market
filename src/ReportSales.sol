// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {DeadlineEscrow} from "./JobEscrowV2.sol";
import {ReportEscrow} from "./ReportEscrow.sol";

/// @notice Fixed-price merchant for historical Hedera testnet net-HBAR reports.
/// @dev Native contract units are tinybar on Hedera and wei on the isolated Anvil rehearsal.
contract ReportSales {
    struct Order {
        address customer;
        uint64 account;
        uint64 start;
        uint64 end;
        bool settled;
        uint256 refund;
    }

    // Mirror Node encodes entity IDs as 10 shard bits, 16 realm bits and 38 number bits.
    uint64 public constant MAX_ACCOUNT = (1 << 38) - 1;
    uint64 public constant REPORT_WINDOW = 1 hours * 1e9;
    uint64 public constant MIRROR_AGE = 5 minutes * 1e9;
    uint64 public constant JOB_DURATION = 30 minutes;
    uint16 public constant BOND_BPS = 2000;

    address public immutable owner;
    address public immutable worker;
    ReportEscrow public immutable escrow;
    uint256 public immutable price;
    uint256 public immutable supplierCost;
    uint256 public settledRevenue;
    uint256 public settledSupplierCost;
    uint256 public withdrawable;
    mapping(uint256 => Order) public orders;

    mapping(address => mapping(bytes32 => uint256)) public orderForRequest;

    event Purchased(uint256 indexed id, address indexed customer, bytes32 criteriaHash, uint256 price, uint256 cost);
    event Settled(uint256 indexed id, bool passed, uint256 revenue, uint256 supplierCost, uint256 refund);
    event Refunded(uint256 indexed id, address indexed destination, uint256 amount);
    event Withdrawn(address indexed destination, uint256 amount);

    error UnsupportedChain();
    error InvalidTerms();
    error WrongCaller();
    error WrongState();
    error PaymentFailed();

    constructor(address reportWorker, address verifier, uint256 salePrice, uint256 cost) {
        if (block.chainid != 296 && block.chainid != 31337) revert UnsupportedChain();
        if (
            reportWorker == address(0) || verifier == address(0) || reportWorker == verifier
                || msg.sender == reportWorker || msg.sender == verifier
                || cost == 0 || salePrice <= cost
        ) revert InvalidTerms();
        owner = msg.sender;
        worker = reportWorker;
        price = salePrice;
        supplierCost = cost;
        escrow = new ReportEscrow(verifier);
    }

    function purchase(uint64 account, uint64 start, uint64 end, bytes32 requestId) external payable returns (uint256 id) {
        if (
            msg.value != price || msg.sender == owner || msg.sender == worker || msg.sender == escrow.trustedVerifier()
                || requestId == bytes32(0) || orderForRequest[msg.sender][requestId] != 0
                || account == 0 || account > MAX_ACCOUNT || end <= start || end - start > REPORT_WINDOW
                || uint256(end) + MIRROR_AGE > block.timestamp * 1e9
        ) revert InvalidTerms();

        bytes32 criteriaHash = keccak256(abi.encode(account, start, end));
        id = escrow.createJob{value: supplierCost}(
            worker, address(0), supplierCost, criteriaHash, uint64(block.timestamp) + JOB_DURATION,
            escrow.trustedVerifier(), BOND_BPS
        );
        orderForRequest[msg.sender][requestId] = id;
        orders[id] = Order({customer: msg.sender, account: account, start: start, end: end, settled: false, refund: 0});
        emit Purchased(id, msg.sender, criteriaHash, price, supplierCost);
    }

    function settle(uint256 id) external {
        Order storage order = orders[id];
        if (order.customer == address(0) || order.settled) revert WrongState();
        // Mark settlement before timeout payouts can invoke a recipient. A revert rolls this back.
        order.settled = true;
        DeadlineEscrow.State state = escrow.stateOf(id);
        if (state == DeadlineEscrow.State.Created || state == DeadlineEscrow.State.Accepted || state == DeadlineEscrow.State.Submitted) {
            escrow.claimTimeout(id);
            state = escrow.stateOf(id);
        }
        if (state == DeadlineEscrow.State.Passed) {
            settledRevenue += price;
            settledSupplierCost += supplierCost;
            withdrawable += price - supplierCost;
            emit Settled(id, true, price, supplierCost, 0);
            return;
        }
        if (state != DeadlineEscrow.State.Failed && state != DeadlineEscrow.State.TimedOut && state != DeadlineEscrow.State.Unreviewed) revert WrongState();
        if (escrow.credits(address(this)) > 0) escrow.claimFor(address(this));
        order.refund = state == DeadlineEscrow.State.Unreviewed ? price : price + escrow.postedBond(id);
        emit Settled(id, false, 0, 0, order.refund);
    }

    function claimRefund(uint256 id, address payable destination) external {
        Order storage order = orders[id];
        if (order.customer != msg.sender) revert WrongCaller();
        if (order.refund == 0) revert WrongState();
        uint256 amount = order.refund;
        order.refund = 0;
        _pay(destination, amount);
        emit Refunded(id, destination, amount);
    }

    function withdraw(address payable destination, uint256 amount) external {
        if (msg.sender != owner) revert WrongCaller();
        if (amount == 0 || amount > withdrawable) revert InvalidTerms();
        withdrawable -= amount;
        _pay(destination, amount);
        emit Withdrawn(destination, amount);
    }

    function _pay(address payable destination, uint256 amount) private {
        if (destination == address(0)) revert InvalidTerms();
        (bool paid,) = destination.call{value: amount}("");
        if (!paid) revert PaymentFailed();
    }

    receive() external payable {
        if (msg.sender != address(escrow)) revert WrongCaller();
    }
}
