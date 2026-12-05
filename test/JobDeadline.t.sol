// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "./Contracts.t.sol";
import {JobEscrowV2, DeadlineEscrow} from "../src/JobEscrowV2.sol";

contract JobDeadlineTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant WORKER = address(11);
    address private constant BUYER = address(12);
    address private constant VERIFIER = address(13);
    uint64 private constant START = 100_000;
    uint64 private constant DUE = START + 10 minutes;

    JobEscrowV2 private escrow;

    function setUp() public {
        vm.warp(START);
        escrow = new JobEscrowV2(VERIFIER);
        vm.deal(BUYER, 10 ether);
        vm.deal(WORKER, 2 ether);
    }

    function open(uint64 due) private returns (uint256) {
        vm.prank(BUYER);
        return escrow.createJob{value: 5 ether}(WORKER, address(0), 5 ether, bytes32(uint256(1)), due, VERIFIER, 2000);
    }

    function accept(uint256 id) private {
        vm.prank(WORKER);
        escrow.accept{value: 1 ether}(id);
    }

    function deliverLateInWindow() private returns (uint256 id) {
        id = open(DUE);
        vm.warp(DUE - 5 minutes);
        accept(id);
        vm.warp(DUE - 1);
        vm.prank(WORKER);
        escrow.submitDelivery(id, bytes32(uint256(2)));
        require(escrow.reviewDeadline(id) == DUE - 1 + 10 minutes);
    }

    function testMinimumCreationAndAcceptanceWindows() public {
        vm.expectRevert(DeadlineEscrow.InvalidTerms.selector);
        open(DUE - 1);
        uint256 id = open(DUE);
        vm.warp(DUE - 5 minutes + 1);
        vm.expectRevert(DeadlineEscrow.DeadlineReached.selector);
        accept(id);
        require(WORKER.balance == 2 ether && escrow.stateOf(id) == DeadlineEscrow.State.Created);
    }

    function testVerifierCanResolveTimelyDeliveryAfterOriginalDeadline() public {
        uint256 id = deliverLateInWindow();
        vm.warp(DUE);
        vm.expectRevert(DeadlineEscrow.TooEarly.selector);
        escrow.claimTimeout(id);
        vm.warp(escrow.reviewDeadline(id) - 1);
        vm.prank(VERIFIER);
        escrow.resolve(id, true);
        require(WORKER.balance == 7 ether && BUYER.balance == 5 ether);
    }

    function testReviewExpiryReturnsPrincipalAndBondToTheirOwnersOnce() public {
        uint256 id = deliverLateInWindow();
        vm.warp(escrow.reviewDeadline(id));
        vm.expectRevert(DeadlineEscrow.DeadlineReached.selector);
        vm.prank(VERIFIER);
        escrow.resolve(id, true);
        escrow.claimTimeout(id);
        require(escrow.stateOf(id) == DeadlineEscrow.State.Unreviewed);
        require(BUYER.balance == 10 ether && WORKER.balance == 2 ether && address(escrow).balance == 0);
        vm.expectRevert(DeadlineEscrow.WrongState.selector);
        escrow.claimTimeout(id);
    }
}
