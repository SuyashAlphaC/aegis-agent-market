// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Versioned escrow for paid reports. Stores the typed delivery alongside its commitment.
contract ReportEscrow {
    enum State {
        None,
        Created,
        Accepted,
        Submitted,
        Passed,
        Failed,
        TimedOut
    }

    struct Job {
        address buyer;
        address worker;
        address verifier;
        uint256 amount;
        uint256 bond;
        bytes32 criteriaHash;
        bytes32 deliveryHash;
        uint64 deadline;
        State state;
    }

    struct Result {
        uint64 transactions;
        int256 netTinybar;
    }

    mapping(uint256 => Result) public results;
    mapping(uint256 => uint256) public postedBond;

    address public immutable trustedVerifier;
    uint256 public jobCount;
    mapping(uint256 => Job) public jobs;
    mapping(address => uint256) public credits;

    event JobCreated(
        uint256 indexed jobId,
        address indexed buyer,
        address indexed worker,
        uint256 amount,
        uint256 bond,
        bytes32 criteriaHash,
        uint64 deadline,
        address verifier
    );
    event JobAccepted(uint256 indexed jobId);
    event Delivered(uint256 indexed jobId, bytes32 deliveryHash);
    event Resolved(uint256 indexed jobId, bool verdict, bool timedOut);
    event PaymentDeferred(address indexed recipient, uint256 amount);
    event PaymentClaimed(address indexed recipient, address indexed destination, uint256 amount);

    error InvalidTerms();
    error WrongState();
    error WrongCaller();
    error DeadlineReached();
    error TooEarly();
    error PaymentFailed();

    constructor(address verifier) {
        if (verifier == address(0)) revert InvalidTerms();
        trustedVerifier = verifier;
    }

    function createJob(
        address worker,
        address token,
        uint256 amount,
        bytes32 criteriaHash,
        uint64 deadline,
        address verifier,
        uint16 bondBps
    ) external payable returns (uint256 id) {
        if (
            token != address(0) || amount == 0 || msg.value != amount || criteriaHash == bytes32(0)
                || worker == address(0) || worker == msg.sender || worker == verifier || verifier != trustedVerifier
                || deadline <= block.timestamp || bondBps == 0 || bondBps > 10_000
        ) {
            revert InvalidTerms();
        }

        // Round up to the smallest native unit so even a small job has a real bond.
        uint256 bond = amount / 10_000 * bondBps + (amount % 10_000 * bondBps + 9_999) / 10_000;
        id = ++jobCount;
        jobs[id] = Job({
            buyer: msg.sender,
            worker: worker,
            verifier: verifier,
            amount: amount,
            bond: bond,
            criteriaHash: criteriaHash,
            deliveryHash: bytes32(0),
            deadline: deadline,
            state: State.Created
        });
        emit JobCreated(id, msg.sender, worker, amount, bond, criteriaHash, deadline, verifier);
    }

    function accept(uint256 id) external payable {
        Job storage job = jobs[id];
        if (job.state != State.Created) revert WrongState();
        if (msg.sender != job.worker) revert WrongCaller();
        if (block.timestamp >= job.deadline) revert DeadlineReached();
        if (msg.value != job.bond) revert InvalidTerms();
        postedBond[id] = msg.value;
        job.state = State.Accepted;
        emit JobAccepted(id);
    }

    function submitReport(uint256 id, uint64 transactions, int256 netTinybar) external {
        Job storage job = jobs[id];
        if (job.state != State.Accepted) revert WrongState();
        if (msg.sender != job.worker) revert WrongCaller();
        if (block.timestamp >= job.deadline) revert DeadlineReached();
        bytes32 deliveryHash = keccak256(abi.encode(job.criteriaHash, transactions, netTinybar));
        results[id] = Result(transactions, netTinybar);
        job.deliveryHash = deliveryHash;
        job.state = State.Submitted;
        emit Delivered(id, deliveryHash);
    }

    function stateOf(uint256 id) external view returns (State) {
        return jobs[id].state;
    }

    function resolve(uint256 id, bool verdict) external {
        Job storage job = jobs[id];
        if (job.state != State.Submitted) revert WrongState();
        if (msg.sender != trustedVerifier) revert WrongCaller();
        if (block.timestamp >= job.deadline) revert DeadlineReached();
        job.state = verdict ? State.Passed : State.Failed;
        emit Resolved(id, verdict, false);
        _pay(verdict ? job.worker : job.buyer, job.amount + job.bond);
    }

    /// @notice The deadline covers delivery and verification. A timeout before acceptance only refunds the price.
    function claimTimeout(uint256 id) external {
        Job storage job = jobs[id];
        State state = job.state;
        if (state != State.Created && state != State.Accepted && state != State.Submitted) revert WrongState();
        if (block.timestamp < job.deadline) revert TooEarly();
        job.state = State.TimedOut;
        emit Resolved(id, false, true);
        _pay(job.buyer, state == State.Created ? job.amount : job.amount + job.bond);
    }

    function _pay(address recipient, uint256 amount) private {
        // Keep resolution final even for contracts with expensive or reverting receive hooks.
        (bool paid,) = payable(recipient).call{value: amount, gas: 30_000}("");
        if (!paid) {
            credits[recipient] += amount;
            emit PaymentDeferred(recipient, amount);
        }
    }

    function claimFor(address recipient) external {
        _claim(recipient, payable(recipient));
    }

    function claimTo(address payable destination) external {
        if (destination == address(0)) revert InvalidTerms();
        _claim(msg.sender, destination);
    }

    function _claim(address recipient, address payable destination) private {
        uint256 amount = credits[recipient];
        if (amount == 0) revert WrongState();
        credits[recipient] = 0;
        (bool paid,) = destination.call{value: amount}("");
        if (!paid) revert PaymentFailed();
        emit PaymentClaimed(recipient, destination, amount);
    }
}
