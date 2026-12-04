// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Small offline doubles for the registry and record operations used by Aegis.
/// The public network integration uses the official ENSv2 contracts.
contract RehearsalRegistry {
    struct State {
        uint8 status;
        uint64 expiry;
        address latestOwner;
        uint256 tokenId;
        uint256 resource;
    }

    address immutable registrar = msg.sender;
    mapping(uint256 => State) private states;
    mapping(string => address) public getResolver;
    mapping(string => address) public getSubregistry;

    function register(
        string calldata label,
        address owner,
        address subregistry,
        address resolver,
        uint256,
        uint64 expiry
    ) external returns (uint256 tokenId) {
        require(msg.sender == registrar && owner != address(0) && expiry > block.timestamp);
        tokenId = uint256(keccak256(bytes(label)));
        require(states[tokenId].expiry <= block.timestamp);
        states[tokenId] = State(2, expiry, owner, tokenId, tokenId);
        getSubregistry[label] = subregistry;
        getResolver[label] = resolver;
    }

    function getState(uint256 id) external view returns (State memory state) {
        state = states[id];
        if (state.expiry <= block.timestamp) state.status = 0;
    }
}

contract RehearsalResolver {
    address immutable registrar = msg.sender;
    mapping(bytes32 => address) public addresses;
    mapping(bytes32 => mapping(string => string)) public texts;
    mapping(uint256 => mapping(address => bool)) private textWriters;

    function setAddress(bytes calldata name, uint256 coinType, bytes calldata value) external {
        require(msg.sender == registrar && coinType == 60 && value.length == 20);
        addresses[keccak256(name)] = address(bytes20(value));
    }

    function setText(bytes calldata name, string calldata key, string calldata value) external {
        require(msg.sender == registrar || textWriters[uint256(keccak256(bytes(key)))][msg.sender]);
        texts[keccak256(name)][key] = value;
    }

    function hasRoles(uint256 resource, uint256 roles, address account) external view returns (bool) {
        return roles == 16 && (account == registrar || textWriters[resource][account]);
    }

    function grantSetterRoles(bytes calldata setter, address account) external returns (bool) {
        require(msg.sender == registrar && bytes4(setter[:4]) == this.setText.selector);
        (, string memory key,) = abi.decode(setter[4:], (bytes, string, string));
        textWriters[uint256(keccak256(bytes(key)))][account] = true;
        return true;
    }

    function multicall(bytes[] calldata calls) external returns (bytes[] memory results) {
        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory result) = address(this).delegatecall(calls[i]);
            require(ok, "Local ENS record write failed");
            results[i] = result;
        }
    }
}

contract RehearsalUniversalResolver {
    RehearsalRegistry immutable root;
    string public parentLabel;
    bytes32 immutable parentHash;

    constructor(address root_, string memory parentLabel_, bytes memory parentWire) {
        root = RehearsalRegistry(root_);
        parentLabel = parentLabel_;
        parentHash = keccak256(parentWire);
    }

    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address) {
        uint256 end = 1 + uint256(uint8(name[0]));
        require(end > 1 && end < name.length && keccak256(name[end:]) == parentHash);
        string memory label = string(name[1:end]);
        RehearsalRegistry child = RehearsalRegistry(root.getSubregistry(parentLabel));
        address resolver = child.getResolver(label);
        require(child.getState(uint256(keccak256(bytes(label)))).status == 2 && resolver != address(0));
        bytes32 key = keccak256(name);
        if (bytes4(data[:4]) == bytes4(keccak256("addr(bytes32)"))) {
            return (abi.encode(RehearsalResolver(resolver).addresses(key)), resolver);
        }
        require(bytes4(data[:4]) == bytes4(keccak256("text(bytes32,string)")));
        (, string memory textKey) = abi.decode(data[4:], (bytes32, string));
        return (abi.encode(RehearsalResolver(resolver).texts(key, textKey)), resolver);
    }
}
