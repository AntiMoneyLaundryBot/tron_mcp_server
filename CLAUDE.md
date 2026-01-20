# TRON MCP Server

MCP server for TRON blockchain operations. Provides tools for balance checks, transactions, energy estimation, and contract calls.

## Commands
- `npm start` - Run the server
- `npm run dev` - Run with watch mode (auto-restart)
- `npm run install-claude` - Install to Claude Desktop config

## Architecture
- ESM modules (`"type": "module"` in package.json)
- Main entry: `src/index.js`
- Modular structure: `src/modules/account/`, `src/modules/blockchain/`, `src/modules/market/`
- Multi-source fallback: TronWeb node → Primary API → Fallback API (configurable via `PRIMARY_API`)

## Key Contracts
- USDT: `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` (6 decimals)

## Gotchas
- USDT energy varies by recipient: ~64k for existing addresses, ~130k for new addresses (without USDT balance)
- Energy price is 210 SUN (not 420) - see commit 86d5013
- TronScan API returns 429 frequently - always use the fallback mechanism in `executeWithFallback()`
- `get_block` truncates transactions by default to prevent token overflow - use `summary: true` or `transactionLimit`

## Environment
- `.env` for configuration (copy from `.env.example`)
- `FULL_NODE_URL` - TRON node URL for `/wallet/*` endpoints (can be self-hosted)
- `TRONGRID_API_URL` - TronGrid API URL for `/v1/*` endpoints (must be TronGrid, self-hosted nodes don't support `/v1/`)
- `TRONGRID_API_KEY` - recommended for higher rate limits
- `TRONSCAN_API_KEY` - recommended for TronScan fallback (avoids 429 errors)
- `PRIMARY_API` - which API to try first: `TRONGRID` or `TRONSCAN` (default: `TRONGRID`)
- `PRIVATE_KEY` - only needed for sending transactions
- `NETWORK` - mainnet/shasta/nile (default: mainnet)

## Testing Addresses
- With USDT balance: `TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD` (~64k energy for transfers)
- Without USDT: `TZ4UXDV5ZhNW7fb2AMSbgfAEZ7hWsnYS2g` (~130k energy for transfers)
- Default sender: `TSLbRevWFn3hktZmfDrzRbDLfEA6RQjNwK`
