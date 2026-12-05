// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "./Contracts.t.sol";
import {DeadlineEscrow} from "../src/JobEscrowV2.sol";
import {ReportEscrow} from "../src/ReportEscrow.sol";
import {ReportSales} from "../src/ReportSales.sol";

interface ChainVm {
    function chainId(uint256 id) external;
}

contract RejectsTransfer {
    receive() external payable {
        revert();
    }
}

contract PaidReportsTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant CUSTOMER = address(0xA01);
    address private constant SECOND = address(0xA02);
    address private constant WORKER = address(0xA03);
    address private constant VERIFIER = address(0xA04);
    uint64 private constant NOW = 100_000;
    uint64 private constant START = (NOW - 800) * 1e9;
    uint64 private constant END = (NOW - 600) * 1e9;
    uint256 private constant PRICE = 8 ether;
    uint256 private constant COST = 5 ether;
    uint256 private constant BOND = 1 ether;

    ReportSales private sales;
    ReportEscrow private escrow;

    function setUp() public {
        vm.warp(NOW);
        sales = new ReportSales(WORKER, VERIFIER, PRICE, COST);
        escrow = sales.escrow();
        vm.deal(CUSTOMER, 3 * PRICE);
        vm.deal(SECOND, 3 * PRICE);
        vm.deal(WORKER, 3 * BOND);
    }

    function buy(address customer) private returns (uint256) {
        vm.prank(customer);
        return sales.purchase{value: PRICE}(123, START, END, bytes32(uint256(1)));
    }

    function complete(uint256 id, bool passed) private {
        vm.prank(WORKER);
        escrow.accept{value: BOND}(id);
        vm.prank(WORKER);
        escrow.submitReport(id, 2, -1_112_568);
        vm.prank(VERIFIER);
        escrow.resolve(id, passed);
    }

    function testPurchasePaysSupplierAndOnlyEarnedMarginCanBeWithdrawn() public {
        uint256 id = buy(CUSTOMER);
        require(address(sales).balance == PRICE - COST && address(escrow).balance == COST);
        require(sales.settledRevenue() == 0 && sales.withdrawable() == 0);
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        sales.withdraw(payable(SECOND), 1);
        complete(id, true);
        require(WORKER.balance == 3 * BOND + COST);
        (,,,,, bytes32 criteriaHash, bytes32 deliveryHash,, DeadlineEscrow.State state) = escrow.jobs(id);
        require(criteriaHash == keccak256(abi.encode(uint64(123), START, END)));
        require(deliveryHash == keccak256(abi.encode(criteriaHash, uint64(2), int256(-1_112_568))));
        require(state == DeadlineEscrow.State.Passed);
        vm.prank(SECOND);
        sales.settle(id);
        require(sales.settledRevenue() == PRICE && sales.settledSupplierCost() == COST);
        vm.expectRevert(ReportSales.WrongState.selector);
        sales.settle(id);
        vm.expectRevert(ReportSales.WrongCaller.selector);
        vm.prank(CUSTOMER);
        sales.withdraw(payable(SECOND), 1);
        sales.withdraw(payable(SECOND), PRICE - COST);
        require(address(sales).balance == 0 && sales.withdrawable() == 0 && SECOND.balance == 3 * PRICE + PRICE - COST);
    }

    function testConcurrentOrdersKeepRefundFundsSeparateFromMargin() public {
        uint256 first = buy(CUSTOMER);
        uint256 second = buy(SECOND);
        complete(first, true);
        complete(second, false);
        sales.settle(first);
        sales.settle(second);
        sales.withdraw(payable(CUSTOMER), PRICE - COST);
        require(address(sales).balance == PRICE + BOND && address(escrow).balance == 0);
        vm.expectRevert(ReportSales.WrongCaller.selector);
        vm.prank(CUSTOMER);
        sales.claimRefund(second, payable(CUSTOMER));
        vm.prank(SECOND);
        sales.claimRefund(second, payable(SECOND));
        require(SECOND.balance == 3 * PRICE + BOND && address(sales).balance == 0);
        require(sales.settledRevenue() == PRICE && sales.settledSupplierCost() == COST);
    }

    function testUnacceptedTimeoutRefundsFullPriceAndCanRetryRejectedTransfer() public {
        uint256 id = buy(CUSTOMER);
        vm.expectRevert(DeadlineEscrow.TooEarly.selector);
        sales.settle(id);
        vm.warp(NOW + sales.JOB_DURATION());
        sales.settle(id);
        RejectsTransfer rejects = new RejectsTransfer();
        vm.expectRevert(ReportSales.PaymentFailed.selector);
        vm.prank(CUSTOMER);
        sales.claimRefund(id, payable(address(rejects)));
        vm.prank(CUSTOMER);
        sales.claimRefund(id, payable(CUSTOMER));
        require(CUSTOMER.balance == 3 * PRICE && sales.settledRevenue() == 0);
        vm.expectRevert(ReportSales.WrongState.selector);
        vm.prank(CUSTOMER);
        sales.claimRefund(id, payable(CUSTOMER));
    }

    function testReviewExpiryRefundsOnlyPriceAcrossConcurrentOrders() public {
        uint256 first = buy(CUSTOMER);
        uint256 second = buy(SECOND);
        vm.prank(WORKER);
        escrow.accept{value: BOND}(first);
        vm.prank(WORKER);
        escrow.accept{value: BOND}(second);
        vm.prank(WORKER);
        escrow.submitReport(first, 2, -42);
        vm.warp(escrow.reviewDeadline(first));
        // The market can settle an outstanding timeout or one already claimed directly.
        sales.settle(first);
        escrow.claimTimeout(second);
        sales.settle(second);
        (,,,,, uint256 reviewedRefund) = sales.orders(first);
        (,,,,, uint256 missedRefund) = sales.orders(second);
        require(reviewedRefund == PRICE && missedRefund == PRICE + BOND);
        require(sales.withdrawable() == 0 && sales.settledRevenue() == 0 && WORKER.balance == 2 * BOND);
        vm.prank(CUSTOMER);
        sales.claimRefund(first, payable(CUSTOMER));
        vm.prank(SECOND);
        sales.claimRefund(second, payable(SECOND));
        require(address(sales).balance == 0 && address(escrow).balance == 0);
    }

    function testDirectAcceptedTimeoutStillReturnsBondToCustomer() public {
        uint256 id = buy(CUSTOMER);
        vm.prank(WORKER);
        escrow.accept{value: BOND}(id);
        vm.warp(NOW + sales.JOB_DURATION());
        escrow.claimTimeout(id);
        sales.settle(id);
        vm.prank(CUSTOMER);
        sales.claimRefund(id, payable(CUSTOMER));
        require(CUSTOMER.balance == 3 * PRICE + BOND);
    }

    function testRejectsWrongValueInvalidWindowAndRoleConflicts() public {
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE - 1}(123, START, END, bytes32(uint256(1)));
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(123, END, START, bytes32(uint256(1)));
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(123, START, NOW * 1e9, bytes32(uint256(1)));
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(123, 0, END, bytes32(uint256(1)));
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(0, START, END, bytes32(uint256(1)));
        vm.deal(WORKER, PRICE);
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(WORKER);
        sales.purchase{value: PRICE}(123, START, END, bytes32(uint256(1)));
        require(escrow.jobCount() == 0);
    }

    function testMirrorAccountNumberBoundary() public {
        uint64 maxAccount = (1 << 38) - 1;
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(maxAccount + 1, START, END, bytes32(uint256(1)));
        vm.prank(CUSTOMER);
        uint256 id = sales.purchase{value: PRICE}(maxAccount, START, END, bytes32(uint256(1)));
        (, uint64 account,,,,) = sales.orders(id);
        require(account == maxAccount && escrow.jobCount() == 1);
    }

    function testOnlyOneOrderCanChargeACustomerPerRequest() public {
        bytes32 ref = bytes32(uint256(1));
        uint256 first = buy(CUSTOMER);
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(123, START, END, ref);
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        vm.prank(CUSTOMER);
        sales.purchase{value: PRICE}(123, START, END, bytes32(0));
        require(sales.orderForRequest(CUSTOMER, ref) == first && escrow.jobCount() == 1 && CUSTOMER.balance == 2 * PRICE);
        uint256 second = buy(SECOND);
        require(sales.orderForRequest(SECOND, ref) == second && second != first);
        vm.prank(CUSTOMER);
        uint256 third = sales.purchase{value: PRICE}(123, START, END, bytes32(uint256(2)));
        require(third != first && escrow.jobCount() == 3);
    }

    function testOnlyWorkerCanSubmitAndOnlyVerifierCanResolve() public {
        uint256 id = buy(CUSTOMER);
        vm.prank(WORKER);
        escrow.accept{value: BOND}(id);
        vm.expectRevert(DeadlineEscrow.WrongCaller.selector);
        vm.prank(CUSTOMER);
        escrow.submitReport(id, 0, 0);
        vm.prank(WORKER);
        escrow.submitReport(id, 0, 0);
        vm.expectRevert(DeadlineEscrow.WrongCaller.selector);
        vm.prank(CUSTOMER);
        escrow.resolve(id, true);
        require(escrow.stateOf(id) == DeadlineEscrow.State.Submitted);
    }

    function testDeploymentRejectsMainnetAndBreakEvenPricing() public {
        vm.expectRevert(ReportSales.InvalidTerms.selector);
        new ReportSales(WORKER, VERIFIER, COST, COST);
        ChainVm(address(vm)).chainId(295);
        vm.expectRevert(ReportSales.UnsupportedChain.selector);
        new ReportSales(WORKER, VERIFIER, PRICE, COST);
    }

    function testHederaTestnetTermsUseTinybarAndPreserveRounding() public {
        ChainVm(address(vm)).chainId(296);
        ReportSales tinybarSales = new ReportSales(WORKER, VERIFIER, 800_000_000, 500_000_001);
        ReportEscrow tinybarEscrow = tinybarSales.escrow();
        vm.prank(CUSTOMER);
        uint256 id = tinybarSales.purchase{value: 800_000_000}(123, START, END, bytes32(uint256(1)));
        vm.prank(WORKER);
        tinybarEscrow.accept{value: 100_000_001}(id);
        require(tinybarEscrow.postedBond(id) == 100_000_001 && address(tinybarSales).balance == 299_999_999);
    }
}
