# Uniswap Trading API integration feedback

Aegis uses the Sepolia Trading API with a contract wallet as swapper and recipient. The buyer requests a native ETH exact-input v4 quote, binds the returned router calldata to an owner-approved commitment and executes through the wallet. Our local end-to-end test measures the ERC-20 the wallet actually received. API request construction and response validation have separate offline tests. The public wallet spent 0.001 Sepolia ETH and received 47.103512 test USDC through the API’s v4 route. Its enforced minimum was 46.867994 USDC. [Sepolia settlement](https://sepolia.etherscan.io/tx/0x8b1377d8e0dcd23aaecb989592603de507c53781b5c6ed89c309c6e99801b908)

- A contract-wallet example showing `swapper`, the output recipient, the transaction sender and the router destination together would simplify integration. The owner and spending agent are separate accounts in Aegis.
- The versioned chain and router table lets us pin a router without trusting the API response to choose a destination. Including the router version and address explicitly in the quote would help a wallet present exactly what its owner approves.
- The distinction between gross quote output and the recipient’s guaranteed post-fee output matters to a smart wallet that enforces a minimum balance increase. A compact example with fees, slippage and `aggregatedOutputs` beside the resulting transaction would make that check easier to reproduce.
- A published, reproducible Sepolia fixture with a funded v4 test pool and a successful native-input transaction would make it easier to distinguish a route-liquidity problem from a wallet-policy problem during a hackathon.

[Implementation](services/swap.ts) · [Regression coverage](test/services.test.ts) · [Developer feedback form](https://developers.uniswap.org/hackathon-feedback)

The feedback form is pending submission by the participant.
