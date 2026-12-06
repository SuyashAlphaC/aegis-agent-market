// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Rehearsal-only output token. It has no monetary value.
contract LocalToken {
    string public constant name = "Aegis Local Dollar";
    string public constant symbol = "LUSD";
    uint8 public constant decimals = 18;
    address public immutable owner = msg.sender;
    address public minter;
    mapping(address => uint256) public balanceOf;
    event Transfer(address indexed from, address indexed to, uint256 value);

    function setMinter(address router) external {
        require(msg.sender == owner && minter == address(0) && router.code.length != 0, "invalid minter");
        minter = router;
    }

    function mint(address to, uint256 amount) external {
        require(msg.sender == minter, "minter only");
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

/// @dev Rehearses the Universal Router entrypoint. The input encoding and fixed rate are local fixtures.
contract LocalRouter {
    LocalToken public immutable outputToken;
    uint256 public constant rate = 2000;

    constructor(address token) {
        outputToken = LocalToken(token);
    }

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable {
        require(commands.length == 1 && commands[0] == 0x10 && inputs.length == 1, "invalid local route");
        require(deadline >= block.timestamp && msg.value > 0, "expired or empty");
        (address recipient, uint256 minimum) = abi.decode(inputs[0], (address, uint256));
        uint256 output = msg.value * rate;
        require(output >= minimum, "insufficient output");
        outputToken.mint(recipient, output);
    }
}
