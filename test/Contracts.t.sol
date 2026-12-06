// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PolicyWallet, PolicyWalletFactory} from "../src/PolicyWallet.sol";
import {JobEscrow} from "../src/JobEscrow.sol";
import {LocalToken, LocalRouter} from "./LocalInfrastructure.sol";

interface Vm {
    function deal(address account, uint256 value) external;
    function prank(address sender) external;
    function expectRevert(bytes4 selector) external;
    function expectEmit(bool topic1, bool topic2, bool topic3, bool data, address emitter) external;
    function warp(uint256 timestamp) external;
}

abstract contract AegisFixture {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant OWNER = address(0xA100);
    address internal constant BUYER_AGENT = address(0xA101);
    address internal constant WORKER = address(0xA102);
    address internal constant VERIFIER = address(0xA103);
    address internal constant OTHER = address(0xA104);
    uint64 internal constant START = 2_000_000;
    uint64 internal constant EXPIRY = START + 5 days;
    uint64 internal constant DEADLINE = START + 1 days;
    bytes32 internal constant CRITERIA = keccak256("fixed-window criteria");
    bytes32 internal constant REPORT = keccak256("committed report");

    PolicyWallet internal wallet;
    JobEscrow internal escrow;
    PolicyWalletFactory internal factory;

    function setUp() public virtual {
        vm.warp(START);
        escrow = new JobEscrow(VERIFIER);
        factory = new PolicyWalletFactory();
        vm.prank(OWNER);
        wallet = PolicyWallet(payable(factory.createWallet(OWNER, BUYER_AGENT, 50, 10, EXPIRY, _recipients())));
        vm.deal(address(wallet), 100);
        vm.deal(WORKER, 100);
    }

    function _recipients() internal view returns (address[] memory recipients) {
        recipients = new address[](2);
        recipients[0] = address(escrow);
        recipients[1] = WORKER;
    }

    function _spend(address to, uint256 amount) internal returns (bool) {
        vm.prank(BUYER_AGENT);
        return wallet.tryExecute(address(0), to, amount);
    }

    function _create(uint256 amount) internal returns (uint256) {
        vm.prank(BUYER_AGENT);
        require(wallet.tryCreateJob(address(escrow), WORKER, amount, CRITERIA, DEADLINE, VERIFIER, 2000));
        return escrow.jobCount();
    }

    function _accept(uint256 jobId, uint256 bond) internal {
        vm.prank(WORKER);
        escrow.accept{value: bond}(jobId);
    }

    function _deliver(uint256 jobId) internal {
        vm.prank(WORKER);
        escrow.submitDelivery(jobId, REPORT);
    }
}

contract WalletTest is AegisFixture {
    event SpendBlocked(address indexed token, address indexed to, uint256 amount, string reason);

    function testFactoryBindsOwnerAndAgentOnce() public {
        require(wallet.owner() == OWNER && wallet.agentKey() == BUYER_AGENT);
        require(factory.walletOf(OWNER, BUYER_AGENT) == address(wallet));
        vm.expectRevert(PolicyWalletFactory.Unauthorized.selector);
        factory.createWallet(OWNER, OTHER, 50, 10, EXPIRY, _recipients());
        vm.prank(OWNER);
        vm.expectRevert(PolicyWalletFactory.AlreadyExists.selector);
        factory.createWallet(OWNER, BUYER_AGENT, 50, 10, EXPIRY, _recipients());
    }

    function testOnlyAgentSpendsOnlyOwnerChangesOrWithdraws() public {
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        wallet.tryExecute(address(0), WORKER, 1);
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        wallet.setPolicy(10, 5, EXPIRY, _recipients());
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        wallet.revoke();
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        wallet.withdrawNative(10);
        vm.prank(OWNER);
        wallet.withdrawNative(10);
        require(OWNER.balance == 10 && address(wallet).balance == 90 && wallet.spent() == 0);
    }

    function testBlockedSpendEmitsWithoutConsumingFunds() public {
        vm.expectEmit(true, true, false, true, address(wallet));
        emit SpendBlocked(address(0), OTHER, 1, "NOT_ALLOWLISTED");
        require(!_spend(OTHER, 1));
        require(!_spend(WORKER, 11));
        require(!_spend(WORKER, 0));
        vm.prank(BUYER_AGENT);
        require(!wallet.tryExecute(address(1), WORKER, 1));
        // Escrow accepts typed deposits and rejects bare native transfers.
        require(!_spend(address(escrow), 1));
        require(wallet.spent() == 0 && wallet.windowStart() == 0 && address(wallet).balance == 100);
    }

    function testRollingWindowStartsOnFirstSuccess() public {
        vm.warp(START + 4 hours);
        require(_spend(WORKER, 10));
        uint64 window = wallet.windowStart();
        require(window == START + 4 hours);
        for (uint256 i; i < 4; ++i) {
            require(_spend(WORKER, 10));
        }
        vm.warp(window + 1 days - 1);
        require(!_spend(WORKER, 1));
        require(wallet.spent() == 50 && wallet.windowStart() == window);
        vm.warp(window + 1 days);
        require(_spend(WORKER, 7));
        require(wallet.spent() == 7 && wallet.windowStart() == window + 1 days);
    }

    function testPolicyChangeReplacesListAndPreservesWindow() public {
        require(_spend(WORKER, 10));
        address[] memory list = new address[](1);
        list[0] = OTHER;
        vm.prank(OWNER);
        wallet.setPolicy(5, 5, EXPIRY, list);
        require(!wallet.allowed(WORKER) && wallet.getAllowlist()[0] == OTHER);
        require(!_spend(OTHER, 1));
        vm.prank(OWNER);
        wallet.setPolicy(12, 5, EXPIRY, list);
        require(!_spend(WORKER, 1) && _spend(OTHER, 2));
        require(wallet.spent() == 12 && wallet.windowStart() == START);
    }

    function testPolicyValidationKeepsPreviousSettings() public {
        address[] memory list = _recipients();
        list[1] = list[0];
        vm.prank(OWNER);
        vm.expectRevert(PolicyWallet.InvalidPolicy.selector);
        wallet.setPolicy(5, 1, EXPIRY, list);
        require(wallet.allowed(WORKER) && wallet.dailyCap() == 50);
    }

    function testExpiryAndPermanentRevocation() public {
        vm.warp(EXPIRY);
        require(!_spend(WORKER, 1));
        vm.prank(OWNER);
        wallet.setPolicy(5, 5, EXPIRY + 1 days, _recipients());
        require(_spend(WORKER, 5));
        vm.prank(OWNER);
        wallet.revoke();
        require(wallet.revoked() && !_spend(WORKER, 1));
        vm.prank(OWNER);
        vm.expectRevert(PolicyWallet.InvalidPolicy.selector);
        wallet.setPolicy(5, 5, EXPIRY + 2 days, _recipients());
    }
}

contract EscrowTest is AegisFixture {
    function testPassPaysWorkerExactlyOnce() public {
        uint256 job = _create(10);
        _accept(job, 2);
        _deliver(job);
        vm.prank(VERIFIER);
        escrow.resolve(job, true);
        (address buyer,, address verifier,,, bytes32 criteria, bytes32 delivery,, JobEscrow.State state) =
            escrow.jobs(job);
        require(buyer == address(wallet) && verifier == VERIFIER && criteria == CRITERIA && delivery == REPORT);
        require(state == JobEscrow.State.Passed);
        require(WORKER.balance == 110 && address(wallet).balance == 90 && address(escrow).balance == 0);
        vm.expectRevert(JobEscrow.WrongState.selector);
        escrow.claimTimeout(job);
        vm.prank(VERIFIER);
        vm.expectRevert(JobEscrow.WrongState.selector);
        escrow.resolve(job, true);
    }

    function testNegativeVerdictRefundsAndSlashesRoundedBond() public {
        uint256 job = _create(7);
        _accept(job, 2);
        _deliver(job);
        vm.prank(VERIFIER);
        escrow.resolve(job, false);
        (,,,,,,,, JobEscrow.State state) = escrow.jobs(job);
        require(state == JobEscrow.State.Failed);
        require(WORKER.balance == 98 && address(wallet).balance == 102 && address(escrow).balance == 0);
        require(wallet.spent() == 7);
    }

    function testCreationChecksPolicyWorkerVerifierAndTerms() public {
        vm.prank(BUYER_AGENT);
        require(!wallet.tryCreateJob(address(escrow), OTHER, 7, CRITERIA, DEADLINE, VERIFIER, 2000));
        vm.prank(BUYER_AGENT);
        require(!wallet.tryCreateJob(OTHER, WORKER, 7, CRITERIA, DEADLINE, VERIFIER, 2000));
        vm.prank(BUYER_AGENT);
        require(!wallet.tryCreateJob(address(escrow), WORKER, 7, CRITERIA, DEADLINE, OTHER, 2000));
        vm.prank(BUYER_AGENT);
        require(!wallet.tryCreateJob(address(escrow), WORKER, 7, CRITERIA, DEADLINE, VERIFIER, 0));
        vm.prank(BUYER_AGENT);
        require(!wallet.tryCreateJob(address(escrow), WORKER, 7, bytes32(0), DEADLINE, VERIFIER, 2000));
        require(escrow.jobCount() == 0 && wallet.spent() == 0 && address(wallet).balance == 100);
    }

    function testAcceptDeliveryAndResolveRequireProperStateAndRoles() public {
        uint256 job = _create(6);
        vm.expectRevert(JobEscrow.WrongState.selector);
        escrow.submitDelivery(job, REPORT);
        vm.expectRevert(JobEscrow.WrongCaller.selector);
        escrow.accept(job);
        vm.prank(WORKER);
        vm.expectRevert(JobEscrow.InvalidTerms.selector);
        escrow.accept{value: 1}(job);
        _accept(job, 2);
        vm.expectRevert(JobEscrow.WrongCaller.selector);
        escrow.submitDelivery(job, REPORT);
        vm.prank(WORKER);
        vm.expectRevert(JobEscrow.InvalidTerms.selector);
        escrow.submitDelivery(job, bytes32(0));
        _deliver(job);
        vm.prank(WORKER);
        vm.expectRevert(JobEscrow.WrongCaller.selector);
        escrow.resolve(job, true);
    }

    function testDeadlineUnacceptedRefundAndAcceptedSlash() public {
        uint256 pending = _create(10);
        uint256 accepted = _create(10);
        _accept(accepted, 2);
        uint256 submitted = _create(10);
        _accept(submitted, 2);
        _deliver(submitted);
        vm.warp(DEADLINE - 1);
        vm.expectRevert(JobEscrow.TooEarly.selector);
        escrow.claimTimeout(accepted);
        vm.warp(DEADLINE);
        vm.prank(WORKER);
        vm.expectRevert(JobEscrow.DeadlineReached.selector);
        escrow.accept{value: 2}(pending);
        vm.prank(WORKER);
        vm.expectRevert(JobEscrow.DeadlineReached.selector);
        escrow.submitDelivery(accepted, REPORT);
        vm.prank(VERIFIER);
        vm.expectRevert(JobEscrow.DeadlineReached.selector);
        escrow.resolve(submitted, true);
        escrow.claimTimeout(pending);
        require(address(wallet).balance == 80);
        escrow.claimTimeout(accepted);
        escrow.claimTimeout(submitted);
        require(address(wallet).balance == 104 && WORKER.balance == 96 && address(escrow).balance == 0);
    }

    function testDeferredPayoutRemainsClaimableByRecipient() public {
        // This test contract has no payable receive hook.
        uint256 job = escrow.createJob{value: 10}(WORKER, address(0), 10, CRITERIA, DEADLINE, VERIFIER, 2000);
        vm.warp(DEADLINE);
        escrow.claimTimeout(job);
        require(escrow.credits(address(this)) == 10);
        vm.expectRevert(JobEscrow.PaymentFailed.selector);
        escrow.claimFor(address(this));
        escrow.claimTo(payable(OTHER));
        require(escrow.credits(address(this)) == 0 && OTHER.balance == 10);
    }

    function testFuzzSmallestRoundedBond(uint64 priceSeed, uint16 bpsSeed) public {
        uint256 price = uint256(priceSeed) + 1;
        uint16 bps = uint16(uint256(bpsSeed) % 10_000 + 1);
        vm.deal(address(this), price);
        uint256 job = escrow.createJob{value: price}(WORKER, address(0), price, CRITERIA, DEADLINE, VERIFIER, bps);
        (,,,, uint256 bond,,,,) = escrow.jobs(job);
        require(bond > 0 && bond <= price && bond * 10_000 >= price * bps);
        require((bond - 1) * 10_000 < price * bps);
    }
}

contract SwapTest is AegisFixture {
    LocalToken private token;
    LocalRouter private router;

    function setUp() public override {
        super.setUp();
        token = new LocalToken();
        router = new LocalRouter(address(token));
        token.setMinter(address(router));
        address[] memory list = new address[](2);
        list[0] = address(router);
        list[1] = address(token);
        vm.prank(OWNER);
        wallet.setPolicy(50, 10, EXPIRY, list);
    }

    function _calldata(address recipient, uint256 minimum) private view returns (bytes memory) {
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(recipient, minimum);
        return abi.encodeCall(router.execute, (hex"10", inputs, DEADLINE));
    }

    function _approve(uint256 minOut, bytes memory data) private {
        vm.prank(OWNER);
        wallet.approveSwap(address(router), address(token), 2, minOut, keccak256(data));
    }

    function _swap(uint256 amount, uint256 minOut, bytes memory data) private returns (bool) {
        vm.prank(BUYER_AGENT);
        return wallet.trySwap(address(router), address(token), amount, minOut, data);
    }

    function testOwnerBoundQuoteIsExactAndSingleUse() public {
        bytes memory data = _calldata(address(wallet), 3900);
        require(!_swap(2, 3900, data));
        vm.prank(BUYER_AGENT);
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        wallet.approveSwap(address(router), address(token), 2, 3900, keccak256(data));
        _approve(3900, data);
        require(!_swap(3, 3900, data));
        require(!_swap(2, 3899, data));
        require(!_swap(2, 3900, _calldata(OTHER, 3900)));
        require(_swap(2, 3900, data));
        require(token.balanceOf(address(wallet)) == 4000 && wallet.spent() == 2 && address(wallet).balance == 98);
        require(!_swap(2, 3900, data));
        vm.prank(OWNER);
        wallet.withdrawToken(address(token), 4000);
        require(token.balanceOf(OWNER) == 4000 && token.balanceOf(address(wallet)) == 0);
    }

    function testOutputMeasuredInWalletAndRollbackIsAtomic() public {
        bytes memory data = _calldata(OTHER, 100);
        _approve(100, data);
        require(!_swap(2, 100, data));
        require(token.balanceOf(OTHER) == 0 && address(router).balance == 0 && wallet.spent() == 0);
        data = _calldata(address(wallet), 100);
        _approve(4001, data);
        require(!_swap(2, 4001, data));
        require(token.balanceOf(address(wallet)) == 0 && address(wallet).balance == 100 && wallet.approvedSwap() != 0);
    }

    function testSwapPolicyChangeInvalidatesApproval() public {
        bytes memory data = _calldata(address(wallet), 100);
        _approve(100, data);
        vm.prank(OWNER);
        wallet.setPolicy(50, 10, EXPIRY, _recipients());
        require(wallet.approvedSwap() == 0);
        require(!_swap(2, 100, data));
        vm.prank(OWNER);
        vm.expectRevert(PolicyWallet.InvalidPolicy.selector);
        wallet.approveSwap(address(router), address(token), 2, 100, keccak256(data));
    }
}
