// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {DeadlineEscrow} from "./JobEscrowV2.sol";

contract ReportEscrow is DeadlineEscrow {
    struct Result {
        uint64 transactions;
        int256 netTinybar;
    }

    mapping(uint256 => Result) public results;

    constructor(address verifier) DeadlineEscrow(verifier) {}

    function submitReport(uint256 id, uint64 transactions, int256 netTinybar) external {
        _submitDelivery(id, keccak256(abi.encode(jobs[id].criteriaHash, transactions, netTinybar)));
        results[id] = Result(transactions, netTinybar);
    }
}
