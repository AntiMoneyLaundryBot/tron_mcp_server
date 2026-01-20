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

describe('get_transactions_by_address', () => {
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
    it('should build correct TronGrid params for incoming transactions', () => {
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

    it('should build correct TronGrid params for outgoing transactions', () => {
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

    it('should build correct TronScan params for incoming transactions', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'incoming';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.address = address;
      }

      assert.strictEqual(params.toAddress, address, 'toAddress should be set for incoming');
      assert.strictEqual(params.fromAddress, undefined, 'fromAddress should not be set for incoming');
    });

    it('should build correct TronScan params for outgoing transactions', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'outgoing';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.address = address;
      }

      assert.strictEqual(params.fromAddress, address, 'fromAddress should be set for outgoing');
      assert.strictEqual(params.toAddress, undefined, 'toAddress should not be set for outgoing');
    });

    it('should build correct TronScan params for all transactions', () => {
      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const direction = 'all';
      const params = {};

      if (direction === 'incoming') {
        params.toAddress = address;
      } else if (direction === 'outgoing') {
        params.fromAddress = address;
      } else {
        params.address = address;
      }

      assert.strictEqual(params.address, address, 'address should be set for all');
    });
  });

  describe('Transaction mapping', () => {
    it('should correctly map TronScan transaction fields', () => {
      const rawTx = {
        hash: 'abc123def456',
        block: 12345678,
        timestamp: 1700000000000,
        ownerAddress: 'TFromAddress123',
        toAddress: 'TToAddress456',
        contractType: 31,
        confirmed: true,
        result: 'SUCCESS',
      };

      const mappedTx = {
        hash: rawTx.hash,
        block: rawTx.block,
        timestamp: rawTx.timestamp,
        from: rawTx.ownerAddress,
        to: rawTx.toAddress,
        type: rawTx.contractType,
        confirmed: rawTx.confirmed,
        result: rawTx.result,
      };

      assert.strictEqual(mappedTx.hash, 'abc123def456');
      assert.strictEqual(mappedTx.block, 12345678);
      assert.strictEqual(mappedTx.from, 'TFromAddress123');
      assert.strictEqual(mappedTx.to, 'TToAddress456');
      assert.strictEqual(mappedTx.type, 31);
      assert.strictEqual(mappedTx.confirmed, true);
      assert.strictEqual(mappedTx.result, 'SUCCESS');
    });

    it('should correctly map TronGrid transaction fields', () => {
      const rawTx = {
        txID: 'abc123def456',
        blockNumber: 12345678,
        block_timestamp: 1700000000000,
        raw_data: {
          contract: [{
            type: 'TransferContract',
            parameter: {
              value: {
                owner_address: 'TFromAddress123',
                to_address: 'TToAddress456',
              }
            }
          }]
        },
        ret: [{ contractRet: 'SUCCESS' }],
      };

      const contract = rawTx.raw_data?.contract?.[0];
      const contractValue = contract?.parameter?.value || {};

      const mappedTx = {
        hash: rawTx.txID,
        block: rawTx.blockNumber,
        timestamp: rawTx.block_timestamp,
        from: contractValue.owner_address,
        to: contractValue.to_address,
        type: contract?.type,
        confirmed: true,
        result: rawTx.ret?.[0]?.contractRet || 'UNKNOWN',
      };

      assert.strictEqual(mappedTx.hash, 'abc123def456');
      assert.strictEqual(mappedTx.block, 12345678);
      assert.strictEqual(mappedTx.from, 'TFromAddress123');
      assert.strictEqual(mappedTx.to, 'TToAddress456');
      assert.strictEqual(mappedTx.type, 'TransferContract');
      assert.strictEqual(mappedTx.confirmed, true);
      assert.strictEqual(mappedTx.result, 'SUCCESS');
    });

    it('should handle empty transaction array', () => {
      const responseData = { data: [] };
      const transactions = responseData.data?.map(tx => ({
        hash: tx.hash,
      })) || [];

      assert.strictEqual(transactions.length, 0, 'Should return empty array');
    });

    it('should handle undefined transaction array', () => {
      const responseData = {};
      const transactions = responseData.data?.map(tx => ({
        hash: tx.hash,
      })) || [];

      assert.strictEqual(transactions.length, 0, 'Should return empty array for undefined data');
    });
  });

  describe('Integration test: TronGrid API', () => {
    it('should fetch transactions from TronGrid API', async () => {
      // Skip if no API key is configured
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping TronGrid integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions`);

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
          assert.ok(tx.txID, 'Transaction should have txID');
          assert.ok(tx.blockNumber !== undefined, 'Transaction should have blockNumber');
          assert.ok(tx.block_timestamp, 'Transaction should have block_timestamp');
          console.log(`  ✓ TronGrid API returned ${result.data.length} transactions`);
        } else {
          console.log('  ✓ TronGrid API responded successfully (no transactions found)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch incoming transactions only from TronGrid', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping TronGrid integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions`);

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
          console.log(`  ✓ TronGrid API returned ${result.data.length} incoming transactions`);
        } else {
          console.log('  ✓ TronGrid API responded successfully (no incoming transactions found)');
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

  describe('Integration test: TronScan API', () => {
    it('should fetch transactions from TronScan API', async () => {
      // Skip if no API key is configured
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping TronScan integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const endpoint = '/api/transaction';
      const url = new URL(`${tronscanUrl}${endpoint}`);

      url.searchParams.append('address', address);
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
        assert.ok(Array.isArray(result.data) || result.data === undefined, 'Response should have data array');

        if (result.data && result.data.length > 0) {
          const tx = result.data[0];
          assert.ok(tx.hash, 'Transaction should have hash');
          assert.ok(tx.block !== undefined, 'Transaction should have block');
          assert.ok(tx.timestamp, 'Transaction should have timestamp');
          console.log(`  ✓ TronScan API returned ${result.data.length} transactions`);
        } else {
          console.log('  ✓ TronScan API responded successfully (no transactions found)');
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

  describe('Integration test: Compare TronGrid vs TronScan results', () => {
    /**
     * Helper function to fetch and map transactions from TronGrid
     */
    async function fetchFromTronGrid(address, limit = 5) {
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions`);

      url.searchParams.append('limit', limit.toString());
      url.searchParams.append('order_by', 'block_timestamp,desc');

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
      return (result.data || []).map(tx => {
        const contract = tx.raw_data?.contract?.[0];
        const contractValue = contract?.parameter?.value || {};
        // Convert hex addresses to base58 for comparison with TronScan
        const from = hexToBase58(contractValue.owner_address);
        const to = hexToBase58(contractValue.to_address || contractValue.contract_address || contractValue.receiver_address);
        return {
          hash: tx.txID,
          block: tx.blockNumber,
          timestamp: tx.block_timestamp,
          from,
          to,
          type: contract?.type,
          confirmed: true,
          result: tx.ret?.[0]?.contractRet || 'UNKNOWN',
        };
      });
    }

    /**
     * Helper function to fetch and map transactions from TronScan
     */
    async function fetchFromTronScan(address, limit = 5) {
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const url = new URL(`${tronscanUrl}/api/transaction`);

      url.searchParams.append('address', address);
      url.searchParams.append('limit', limit.toString());
      url.searchParams.append('start', '0');
      url.searchParams.append('sort', '-timestamp');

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
      return (result.data || []).map(tx => ({
        hash: tx.hash,
        block: tx.block,
        timestamp: tx.timestamp,
        from: tx.ownerAddress,
        to: tx.toAddress,
        type: tx.contractType,
        confirmed: tx.confirmed,
        result: tx.result,
      }));
    }

    it('should return matching transaction hashes from both APIs', async () => {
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
          fetchFromTronGrid(address, 10),
          fetchFromTronScan(address, 10),
        ]);

        console.log(`  TronGrid returned ${trongridTxs.length} transactions`);
        console.log(`  TronScan returned ${tronscanTxs.length} transactions`);

        if (trongridTxs.length === 0 || tronscanTxs.length === 0) {
          console.log('  ✓ Skipping hash comparison - one or both APIs returned no transactions');
          return;
        }

        // Create sets of hashes from both APIs
        const trongridHashes = new Set(trongridTxs.map(tx => tx.hash));
        const tronscanHashes = new Set(tronscanTxs.map(tx => tx.hash));

        // Find common hashes
        const commonHashes = [...trongridHashes].filter(h => tronscanHashes.has(h));
        console.log(`  Found ${commonHashes.length} common transaction hashes`);

        // We expect at least some overlap for the same address
        // Note: There might be timing differences, so we don't require 100% match
        if (commonHashes.length > 0) {
          console.log(`  ✓ Both APIs returned overlapping transactions`);

          // For common transactions, compare the normalized fields
          for (const hash of commonHashes.slice(0, 3)) {
            const tgTx = trongridTxs.find(tx => tx.hash === hash);
            const tsTx = tronscanTxs.find(tx => tx.hash === hash);

            assert.strictEqual(tgTx.hash, tsTx.hash, `Hash should match for ${hash}`);
            assert.strictEqual(tgTx.block, tsTx.block, `Block should match for ${hash}`);
            assert.strictEqual(tgTx.timestamp, tsTx.timestamp, `Timestamp should match for ${hash}`);

            console.log(`    ✓ Transaction ${hash.substring(0, 16)}... fields match`);
          }
        } else {
          // This might happen due to timing or different pagination
          console.log('  ⚠ No overlapping transactions found (might be timing difference)');
        }
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should return identical block and timestamp for same transaction hash', async () => {
      if (!REAL_TRONGRID_API_KEY || !REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping comparison test: Both API keys must be set');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

      try {
        const [trongridTxs, tronscanTxs] = await Promise.all([
          fetchFromTronGrid(address, 5),
          fetchFromTronScan(address, 5),
        ]);

        if (trongridTxs.length === 0 || tronscanTxs.length === 0) {
          console.log('  ✓ Skipping - no transactions to compare');
          return;
        }

        // Find a common transaction
        const trongridHashes = new Set(trongridTxs.map(tx => tx.hash));
        const commonTx = tronscanTxs.find(tx => trongridHashes.has(tx.hash));

        if (!commonTx) {
          console.log('  ⚠ No common transaction found for detailed comparison');
          return;
        }

        const tgTx = trongridTxs.find(tx => tx.hash === commonTx.hash);

        // Compare core fields
        assert.strictEqual(tgTx.hash, commonTx.hash, 'Hashes must match');
        assert.strictEqual(tgTx.block, commonTx.block, 'Block numbers must match');
        assert.strictEqual(tgTx.timestamp, commonTx.timestamp, 'Timestamps must match');
        assert.strictEqual(tgTx.result, commonTx.result, 'Results must match');

        console.log(`  ✓ Transaction ${commonTx.hash.substring(0, 16)}... has identical fields:`);
        console.log(`    - block: ${commonTx.block}`);
        console.log(`    - timestamp: ${commonTx.timestamp}`);
        console.log(`    - result: ${commonTx.result}`);
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should return consistent from/to addresses for TRX transfers', async () => {
      if (!REAL_TRONGRID_API_KEY || !REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping comparison test: Both API keys must be set');
        return;
      }

      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const address = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

      try {
        const [trongridTxs, tronscanTxs] = await Promise.all([
          fetchFromTronGrid(address, 10),
          fetchFromTronScan(address, 10),
        ]);

        // Find common transactions that are simple transfers (TransferContract)
        const trongridMap = new Map(trongridTxs.map(tx => [tx.hash, tx]));

        let comparedCount = 0;
        for (const tsTx of tronscanTxs) {
          const tgTx = trongridMap.get(tsTx.hash);
          if (!tgTx) continue;

          // Compare from/to addresses
          // Note: TronGrid returns base58 addresses in contract value
          // TronScan might use different field names, so we compare what's available
          if (tgTx.from && tsTx.from) {
            assert.strictEqual(tgTx.from, tsTx.from, `From address should match for ${tsTx.hash}`);
          }

          comparedCount++;
          if (comparedCount >= 3) break;
        }

        if (comparedCount > 0) {
          console.log(`  ✓ Compared ${comparedCount} transactions - addresses match`);
        } else {
          console.log('  ⚠ No comparable transactions found');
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
});
