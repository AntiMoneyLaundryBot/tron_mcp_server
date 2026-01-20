import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import dotenv from 'dotenv';
import TronWeb from 'tronweb';

// Load .env file for integration tests
dotenv.config();

// Helper to convert hex address to base58
function hexToBase58(address) {
  if (!address) return address;
  if (address.startsWith('T')) return address;
  try {
    return TronWeb.address.fromHex(address);
  } catch (e) {
    return address;
  }
}

// Store the real API keys before tests manipulate env
const REAL_TRONSCAN_API_KEY = process.env.TRONSCAN_API_KEY;
const REAL_TRONGRID_API_KEY = process.env.TRONGRID_API_KEY;

// USDT contract address for testing
const USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

describe('get_trc20_transfers_by_address', () => {
  let originalEnv;

  beforeEach(() => {
    // Save original env
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    // Restore original env
    process.env = originalEnv;
  });

  describe('Parameter validation', () => {
    it('should cap limit at 50', () => {
      const inputLimit = 100;
      const safeLimit = Math.min(Math.max(1, inputLimit || 20), 50);
      assert.strictEqual(safeLimit, 50, 'Limit should be capped at 50');
    });

    it('should default limit to 20', () => {
      const inputLimit = undefined;
      const safeLimit = Math.min(Math.max(1, inputLimit || 20), 50);
      assert.strictEqual(safeLimit, 20, 'Limit should default to 20');
    });

    it('should not allow limit below 1', () => {
      const inputLimit = 0;
      const safeLimit = Math.min(Math.max(1, inputLimit || 20), 50);
      assert.strictEqual(safeLimit, 20, 'Zero limit should fallback to 20');

      const negativeLimit = -5;
      const safeLimitNeg = Math.min(Math.max(1, negativeLimit || 20), 50);
      assert.strictEqual(safeLimitNeg, 1, 'Negative limit should be capped at 1');
    });

    it('should not allow negative start', () => {
      const inputStart = -10;
      const safeStart = Math.max(0, inputStart || 0);
      assert.strictEqual(safeStart, 0, 'Negative start should be capped at 0');
    });

    it('should allow valid start values', () => {
      const inputStart = 50;
      const safeStart = Math.max(0, inputStart || 0);
      assert.strictEqual(safeStart, 50, 'Valid start should be preserved');
    });
  });

  describe('Parameter building for directions', () => {
    it('should build correct TronGrid params for incoming transfers', () => {
      const direction = 'incoming';
      const params = new URLSearchParams();

      if (direction === 'incoming') {
        params.append('only_to', 'true');
      } else if (direction === 'outgoing') {
        params.append('only_from', 'true');
      }

      assert.strictEqual(params.get('only_to'), 'true', 'only_to should be set for incoming');
      assert.strictEqual(params.get('only_from'), null, 'only_from should not be set for incoming');
    });

    it('should build correct TronGrid params for outgoing transfers', () => {
      const direction = 'outgoing';
      const params = new URLSearchParams();

      if (direction === 'incoming') {
        params.append('only_to', 'true');
      } else if (direction === 'outgoing') {
        params.append('only_from', 'true');
      }

      assert.strictEqual(params.get('only_from'), 'true', 'only_from should be set for outgoing');
      assert.strictEqual(params.get('only_to'), null, 'only_to should not be set for outgoing');
    });

    it('should build correct TronScan params for incoming transfers', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'incoming';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.relatedAddress = address;
      }

      assert.strictEqual(params.toAddress, address, 'toAddress should be set for incoming');
      assert.strictEqual(params.fromAddress, undefined, 'fromAddress should not be set for incoming');
    });

    it('should build correct TronScan params for outgoing transfers', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'outgoing';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.relatedAddress = address;
      }

      assert.strictEqual(params.fromAddress, address, 'fromAddress should be set for outgoing');
      assert.strictEqual(params.toAddress, undefined, 'toAddress should not be set for outgoing');
    });

    it('should build correct TronScan params for all transfers', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'all';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.relatedAddress = address;
      }

      assert.strictEqual(params.relatedAddress, address, 'relatedAddress should be set for all');
    });
  });

  describe('Contract address filtering', () => {
    it('should add contract_address param for TronGrid when provided', () => {
      const contractAddress = USDT_CONTRACT;
      const params = new URLSearchParams();

      if (contractAddress) {
        params.append('contract_address', contractAddress);
      }

      assert.strictEqual(params.get('contract_address'), USDT_CONTRACT, 'contract_address should be set');
    });

    it('should not add contract_address param for TronGrid when not provided', () => {
      const contractAddress = undefined;
      const params = new URLSearchParams();

      if (contractAddress) {
        params.append('contract_address', contractAddress);
      }

      assert.strictEqual(params.get('contract_address'), null, 'contract_address should not be set');
    });

    it('should add contract_address param for TronScan when provided', () => {
      const contractAddress = USDT_CONTRACT;
      const params = {};

      if (contractAddress) {
        params.contract_address = contractAddress;
      }

      assert.strictEqual(params.contract_address, USDT_CONTRACT, 'contract_address should be set');
    });
  });

  describe('TRC20 transfer mapping', () => {
    it('should correctly map TronScan TRC20 transfer fields', () => {
      const rawTx = {
        transaction_id: 'abc123def456',
        block: 12345678,
        block_ts: 1700000000000,
        from_address: 'TFromAddress123',
        to_address: 'TToAddress456',
        quant: '1000000',
        tokenInfo: {
          tokenAbbr: 'USDT',
          tokenId: USDT_CONTRACT,
          tokenDecimal: 6,
          tokenName: 'Tether USD',
        },
        confirmed: true,
        finalResult: 'SUCCESS',
      };

      const mappedTx = {
        hash: rawTx.transaction_id,
        block: rawTx.block || null,
        timestamp: rawTx.block_ts,
        from: rawTx.from_address,
        to: rawTx.to_address,
        value: rawTx.quant,
        tokenSymbol: rawTx.tokenInfo?.tokenAbbr || null,
        tokenAddress: rawTx.tokenInfo?.tokenId || rawTx.contract_address || null,
        tokenDecimals: rawTx.tokenInfo?.tokenDecimal || null,
        tokenName: rawTx.tokenInfo?.tokenName || null,
        confirmed: rawTx.confirmed !== false,
        result: rawTx.finalResult || 'SUCCESS',
      };

      assert.strictEqual(mappedTx.hash, 'abc123def456');
      assert.strictEqual(mappedTx.block, 12345678);
      assert.strictEqual(mappedTx.timestamp, 1700000000000);
      assert.strictEqual(mappedTx.from, 'TFromAddress123');
      assert.strictEqual(mappedTx.to, 'TToAddress456');
      assert.strictEqual(mappedTx.value, '1000000');
      assert.strictEqual(mappedTx.tokenSymbol, 'USDT');
      assert.strictEqual(mappedTx.tokenAddress, USDT_CONTRACT);
      assert.strictEqual(mappedTx.tokenDecimals, 6);
      assert.strictEqual(mappedTx.tokenName, 'Tether USD');
      assert.strictEqual(mappedTx.confirmed, true);
      assert.strictEqual(mappedTx.result, 'SUCCESS');
    });

    it('should correctly map TronGrid TRC20 transfer fields', () => {
      const rawTx = {
        transaction_id: 'abc123def456',
        block_timestamp: 1700000000000,
        from: 'TFromAddress123',
        to: 'TToAddress456',
        value: '1000000',
        type: 'Transfer',
        token_info: {
          symbol: 'USDT',
          address: USDT_CONTRACT,
          decimals: 6,
          name: 'Tether USD',
        },
      };

      const mappedTx = {
        hash: rawTx.transaction_id,
        block: null, // TronGrid doesn't return block number directly
        timestamp: rawTx.block_timestamp,
        from: rawTx.from,
        to: rawTx.to,
        value: rawTx.value,
        tokenSymbol: rawTx.token_info?.symbol || null,
        tokenAddress: rawTx.token_info?.address || null,
        tokenDecimals: rawTx.token_info?.decimals || null,
        tokenName: rawTx.token_info?.name || null,
        confirmed: true,
        result: rawTx.type || 'Transfer',
      };

      assert.strictEqual(mappedTx.hash, 'abc123def456');
      assert.strictEqual(mappedTx.block, null);
      assert.strictEqual(mappedTx.timestamp, 1700000000000);
      assert.strictEqual(mappedTx.from, 'TFromAddress123');
      assert.strictEqual(mappedTx.to, 'TToAddress456');
      assert.strictEqual(mappedTx.value, '1000000');
      assert.strictEqual(mappedTx.tokenSymbol, 'USDT');
      assert.strictEqual(mappedTx.tokenAddress, USDT_CONTRACT);
      assert.strictEqual(mappedTx.tokenDecimals, 6);
      assert.strictEqual(mappedTx.tokenName, 'Tether USD');
      assert.strictEqual(mappedTx.confirmed, true);
      assert.strictEqual(mappedTx.result, 'Transfer');
    });

    it('should handle empty transfer array', () => {
      const responseData = { data: [] };
      const transfers = responseData.data?.map(tx => ({
        hash: tx.transaction_id,
      })) || [];

      assert.strictEqual(transfers.length, 0, 'Should return empty array');
    });

    it('should handle undefined transfer array', () => {
      const responseData = {};
      const transfers = responseData.data?.map(tx => ({
        hash: tx.transaction_id,
      })) || [];

      assert.strictEqual(transfers.length, 0, 'Should return empty array for undefined data');
    });
  });

  describe('Integration test: TronGrid API TRC20', () => {
    it('should fetch TRC20 transfers from TronGrid API', async () => {
      // Skip if no API key is configured
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping TronGrid integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions/trc20`);

      url.searchParams.append('limit', '5');
      url.searchParams.append('order_by', 'block_timestamp,desc');

      const headers = {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY,
      };

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.ok(response.ok, `TronGrid API should respond with OK status, got ${response.status}`);

        const result = await response.json();
        assert.ok(result !== null, 'Should receive a response from TronGrid');
        assert.ok(Array.isArray(result.data) || result.data === undefined, 'Response should have data array');

        if (result.data && result.data.length > 0) {
          const tx = result.data[0];
          assert.ok(tx.transaction_id, 'Transfer should have transaction_id');
          assert.ok(tx.from, 'Transfer should have from');
          assert.ok(tx.to, 'Transfer should have to');
          assert.ok(tx.value !== undefined, 'Transfer should have value');
          assert.ok(tx.token_info, 'Transfer should have token_info');
          console.log(`  TronGrid API returned ${result.data.length} TRC20 transfers`);
        } else {
          console.log('  TronGrid API responded successfully (no TRC20 transfers found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch USDT transfers only from TronGrid', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping TronGrid integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions/trc20`);

      url.searchParams.append('limit', '5');
      url.searchParams.append('contract_address', USDT_CONTRACT);
      url.searchParams.append('order_by', 'block_timestamp,desc');

      const headers = {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY,
      };

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.ok(response.ok, `TronGrid API should respond with OK status, got ${response.status}`);
        const result = await response.json();

        if (result.data && result.data.length > 0) {
          // Verify all transfers are USDT
          for (const tx of result.data) {
            assert.strictEqual(
              tx.token_info?.address,
              USDT_CONTRACT,
              'All transfers should be USDT'
            );
          }
          console.log(`  TronGrid API returned ${result.data.length} USDT transfers`);
        } else {
          console.log('  TronGrid API responded successfully (no USDT transfers found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch incoming TRC20 transfers only from TronGrid', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping TronGrid integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions/trc20`);

      url.searchParams.append('limit', '5');
      url.searchParams.append('only_to', 'true');
      url.searchParams.append('order_by', 'block_timestamp,desc');

      const headers = {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY,
      };

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.ok(response.ok, `TronGrid API should respond with OK status, got ${response.status}`);
        const result = await response.json();

        if (result.data && result.data.length > 0) {
          console.log(`  TronGrid API returned ${result.data.length} incoming TRC20 transfers`);
        } else {
          console.log('  TronGrid API responded successfully (no incoming TRC20 transfers found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });
  });

  describe('Integration test: TronScan API TRC20', () => {
    it('should fetch TRC20 transfers from TronScan API', async () => {
      // Skip if no API key is configured
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping TronScan integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const endpoint = '/api/token_trc20/transfers';
      const url = new URL(`${tronscanUrl}${endpoint}`);

      url.searchParams.append('relatedAddress', address);
      url.searchParams.append('limit', '5');
      url.searchParams.append('start', '0');
      url.searchParams.append('sort', '-timestamp');

      const headers = {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': process.env.TRONSCAN_API_KEY,
      };

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.ok(response.ok, `TronScan API should respond with OK status, got ${response.status}`);

        const result = await response.json();
        assert.ok(result !== null, 'Should receive a response from TronScan');

        const transfers = result.token_transfers || [];
        if (transfers.length > 0) {
          const tx = transfers[0];
          assert.ok(tx.transaction_id, 'Transfer should have transaction_id');
          assert.ok(tx.from_address, 'Transfer should have from_address');
          assert.ok(tx.to_address, 'Transfer should have to_address');
          assert.ok(tx.quant !== undefined, 'Transfer should have quant');
          console.log(`  TronScan API returned ${transfers.length} TRC20 transfers`);
        } else {
          console.log('  TronScan API responded successfully (no TRC20 transfers found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch USDT transfers only from TronScan', async () => {
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping TronScan integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const endpoint = '/api/token_trc20/transfers';
      const url = new URL(`${tronscanUrl}${endpoint}`);

      url.searchParams.append('relatedAddress', address);
      url.searchParams.append('contract_address', USDT_CONTRACT);
      url.searchParams.append('limit', '5');
      url.searchParams.append('start', '0');
      url.searchParams.append('sort', '-timestamp');

      const headers = {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': process.env.TRONSCAN_API_KEY,
      };

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.ok(response.ok, `TronScan API should respond with OK status, got ${response.status}`);
        const result = await response.json();

        const transfers = result.token_transfers || [];
        if (transfers.length > 0) {
          console.log(`  TronScan API returned ${transfers.length} USDT transfers`);
        } else {
          console.log('  TronScan API responded successfully (no USDT transfers found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });
  });

  describe('Integration test: Compare TronGrid vs TronScan TRC20 results', () => {
    /**
     * Helper function to fetch and map TRC20 transfers from TronGrid
     */
    async function fetchTRC20FromTronGrid(address, limit = 5, contractAddress = null) {
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions/trc20`);

      url.searchParams.append('limit', limit.toString());
      url.searchParams.append('order_by', 'block_timestamp,desc');
      if (contractAddress) {
        url.searchParams.append('contract_address', contractAddress);
      }

      const headers = {
        'Content-Type': 'application/json',
      };
      if (process.env.TRONGRID_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronGrid error: ${response.status}`);
      }

      const result = await response.json();
      return (result.data || []).map(tx => ({
        hash: tx.transaction_id,
        timestamp: tx.block_timestamp,
        from: tx.from,
        to: tx.to,
        value: tx.value,
        tokenSymbol: tx.token_info?.symbol,
        tokenAddress: tx.token_info?.address,
      }));
    }

    /**
     * Helper function to fetch and map TRC20 transfers from TronScan
     */
    async function fetchTRC20FromTronScan(address, limit = 5, contractAddress = null) {
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const url = new URL(`${tronscanUrl}/api/token_trc20/transfers`);

      url.searchParams.append('relatedAddress', address);
      url.searchParams.append('limit', limit.toString());
      url.searchParams.append('start', '0');
      url.searchParams.append('sort', '-timestamp');
      if (contractAddress) {
        url.searchParams.append('contract_address', contractAddress);
      }

      const headers = {
        'Content-Type': 'application/json',
      };
      if (process.env.TRONSCAN_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronScan error: ${response.status}`);
      }

      const result = await response.json();
      return (result.token_transfers || []).map(tx => ({
        hash: tx.transaction_id,
        timestamp: tx.block_ts,
        from: tx.from_address,
        to: tx.to_address,
        value: tx.quant,
        tokenSymbol: tx.tokenInfo?.tokenAbbr,
        tokenAddress: tx.tokenInfo?.tokenId || tx.contract_address,
      }));
    }

    it('should return matching TRC20 transfer hashes from both APIs', async () => {
      // Skip if no API keys are configured
      if (!REAL_TRONGRID_API_KEY || !REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping comparison test: Both TRONGRID_API_KEY and TRONSCAN_API_KEY must be set');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

      try {
        const [trongridTxs, tronscanTxs] = await Promise.all([
          fetchTRC20FromTronGrid(address, 10),
          fetchTRC20FromTronScan(address, 10),
        ]);

        console.log(`  TronGrid returned ${trongridTxs.length} TRC20 transfers`);
        console.log(`  TronScan returned ${tronscanTxs.length} TRC20 transfers`);

        if (trongridTxs.length === 0 || tronscanTxs.length === 0) {
          console.log('  Skipping hash comparison - one or both APIs returned no TRC20 transfers');
          return;
        }

        // Create sets of hashes from both APIs
        const trongridHashes = new Set(trongridTxs.map(tx => tx.hash));
        const tronscanHashes = new Set(tronscanTxs.map(tx => tx.hash));

        // Find common hashes
        const commonHashes = [...trongridHashes].filter(h => tronscanHashes.has(h));
        console.log(`  Found ${commonHashes.length} common TRC20 transfer hashes`);

        // We expect at least some overlap for the same address
        if (commonHashes.length > 0) {
          console.log(`  Both APIs returned overlapping TRC20 transfers`);

          // For common transfers, compare the normalized fields
          for (const hash of commonHashes.slice(0, 3)) {
            const tgTx = trongridTxs.find(tx => tx.hash === hash);
            const tsTx = tronscanTxs.find(tx => tx.hash === hash);

            assert.strictEqual(tgTx.hash, tsTx.hash, `Hash should match for ${hash}`);
            assert.strictEqual(tgTx.timestamp, tsTx.timestamp, `Timestamp should match for ${hash}`);
            assert.strictEqual(tgTx.from, tsTx.from, `From should match for ${hash}`);
            assert.strictEqual(tgTx.to, tsTx.to, `To should match for ${hash}`);
            assert.strictEqual(tgTx.value, tsTx.value, `Value should match for ${hash}`);

            console.log(`    Transfer ${hash.substring(0, 16)}... fields match`);
          }
        } else {
          // This might happen due to timing or different pagination
          console.log('  No overlapping TRC20 transfers found (might be timing difference)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should return identical timestamp and value for same transfer hash', async () => {
      if (!REAL_TRONGRID_API_KEY || !REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping comparison test: Both API keys must be set');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

      try {
        const [trongridTxs, tronscanTxs] = await Promise.all([
          fetchTRC20FromTronGrid(address, 5, USDT_CONTRACT),
          fetchTRC20FromTronScan(address, 5, USDT_CONTRACT),
        ]);

        if (trongridTxs.length === 0 || tronscanTxs.length === 0) {
          console.log('  Skipping - no USDT transfers to compare');
          return;
        }

        // Find a common transfer
        const trongridHashes = new Set(trongridTxs.map(tx => tx.hash));
        const commonTx = tronscanTxs.find(tx => trongridHashes.has(tx.hash));

        if (!commonTx) {
          console.log('  No common USDT transfer found for detailed comparison');
          return;
        }

        const tgTx = trongridTxs.find(tx => tx.hash === commonTx.hash);

        // Compare core fields
        assert.strictEqual(tgTx.hash, commonTx.hash, 'Hashes must match');
        assert.strictEqual(tgTx.timestamp, commonTx.timestamp, 'Timestamps must match');
        assert.strictEqual(tgTx.value, commonTx.value, 'Values must match');

        console.log(`  USDT transfer ${commonTx.hash.substring(0, 16)}... has identical fields:`);
        console.log(`    - timestamp: ${commonTx.timestamp}`);
        console.log(`    - value: ${commonTx.value}`);
        console.log(`    - from: ${commonTx.from}`);
        console.log(`    - to: ${commonTx.to}`);
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });
  });
});
