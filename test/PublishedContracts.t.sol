// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ArtifactVm {
    function getCode(string calldata artifact) external view returns (bytes memory);
}

contract PublishedContractsTest {
    ArtifactVm private constant vm = ArtifactVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    // Creation bytecode verified against the Hedera and Sepolia deployments in web/public/live.json.
    function testPublishedMarketBytecodeIsReproducible() public view {
        require(
            keccak256(vm.getCode("JobEscrow.sol:JobEscrow"))
                == 0xc984b455e4dedcf1d7599a8d10452592978d32431f42c1d731b977e4c1224020,
            "JobEscrow"
        );
        require(
            keccak256(vm.getCode("PolicyWallet.sol:PolicyWalletFactory"))
                == 0x6a1aefd3427dde4f8bb04920c35565189efa3e54fe80e68429d0185bce79ff23,
            "PolicyWalletFactory"
        );
        require(
            keccak256(vm.getCode("PolicyWallet.sol:PolicyWallet"))
                == 0xda11ddd9071c0dc6063634c37f708f0ab4b93cc4ea7fa3eb33a4d7b62d192118,
            "PolicyWallet"
        );
    }
}
