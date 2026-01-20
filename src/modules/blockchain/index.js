/**
 * Blockchain Module for TRON MCP Server
 * Handles blockchain-related operations like transactions, blocks, and block numbers
 */

import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import fetch from 'node-fetch';
import fs from 'fs/promises';
import path from 'path';

export class BlockchainModule {
  constructor(tronWeb, trongridApiCall, tronscanApiCall, tronScanAPI, trongridRateLimiter = null, tronscanRateLimiter = null) {
    if (!tronWeb) {
      throw new Error('BlockchainModule requires tronWeb instance');
    }
    this.tronWeb = tronWeb;
    this.trongridApiCall = trongridApiCall;
    this.tronscanApiCall = tronscanApiCall;
    this.tronScanAPI = tronScanAPI;
    this.trongridRateLimiter = trongridRateLimiter;
    this.tronscanRateLimiter = tronscanRateLimiter;

    // Cache for TronGrid TRC20 pagination fingerprints
    this.trc20FingerprintCache = new Map();
  }

  /**
   * Generate cache key for TRC20 fingerprint caching
   * @param {string} address - TRON address
   * @param {string} contractAddress - TRC20 contract address (optional)
   * @param {string} direction - Filter direction
   * @returns {string} Cache key
   */
  getTRC20CacheKey(address, contractAddress, direction) {
    return `${address}_${contractAddress || 'all'}_${direction}`;
  }

  /**
   * Check if TronScan should be the primary API
   * @returns {boolean} True if PRIMARY_API is set to TRONSCAN
   */
  isTronScanPrimary() {
    const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
    return primaryApi === 'TRONSCAN';
  }

  /**
   * Get transaction details by hash
   */
  async getTransaction({ txHash }) {
    try {
      // Try TronWeb (local node) first
      try {
        const transaction = await this.tronWeb.trx.getTransaction(txHash);
        const transactionInfo = await this.tronWeb.trx.getTransactionInfo(txHash);
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                transaction,
                info: transactionInfo,
                source: 'tronweb_node'
              }, null, 2),
            },
          ],
        };
      } catch (nodeError) {
        console.error('TronWeb failed, trying TronGrid API:', nodeError.message);
        
        // Fallback to TronGrid API
        try {
          const transactionResult = await this.trongridApiCall({ 
            endpoint: '/wallet/gettransactionbyid', 
            method: 'POST', 
            data: { value: txHash }
          });
          
          const infoResult = await this.trongridApiCall({ 
            endpoint: '/wallet/gettransactioninfobyid', 
            method: 'POST', 
            data: { value: txHash }
          });
          
          const transaction = JSON.parse(transactionResult.content[0].text).result;
          const info = JSON.parse(infoResult.content[0].text).result;
          
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  transaction,
                  info,
                  source: 'trongrid_api'
                }, null, 2),
              },
            ],
          };
        } catch (trongridError) {
          console.error('TronGrid failed, trying TronScan API:', trongridError.message);
          
          // Fallback to TronScan
          try {
            const result = await this.tronscanApiCall({ 
              endpoint: '/api/transaction-info', 
              params: { hash: txHash }
            });
            
            const txData = JSON.parse(result.content[0].text).result;
            
            return {
              content: [
                {
                type: 'text',
                text: JSON.stringify({
                  transaction: txData,
                  info: txData, // TronScan combines both
                  source: 'tronscan_api'
                }, null, 2),
                },
              ],
            };
          } catch (tronscanError) {
            throw new Error(`All sources failed: ${nodeError.message}, ${trongridError.message}, ${tronscanError.message}`);
          }
        }
      }
    } catch (error) {
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to get transaction: ${error.message}`
      );
    }
  }

  /**
   * Get transactions for an address with optional direction filtering
   * Uses TronGrid as primary source with TronScan fallback
   * @param {Object} params
   * @param {string} params.address - TRON address to query transactions for
   * @param {string} params.direction - Filter: "incoming", "outgoing", or "all" (default: "all")
   * @param {number} params.limit - Max transactions to return (default: 20, max: 50)
   * @param {number} params.start - Pagination offset (default: 0)
   */
  async getTransactionsByAddress({ address, direction = 'all', limit = 20, start = 0 }) {
    try {
      // Validate and cap limit
      const safeLimit = Math.min(Math.max(1, limit || 20), 50);
      const safeStart = Math.max(0, start || 0);

      // Determine primary and fallback APIs based on PRIMARY_API setting
      const useTronScanFirst = this.isTronScanPrimary();
      const primaryFetch = useTronScanFirst
        ? () => this.getTransactionsByAddressFromTronScan({ address, direction, limit: safeLimit, start: safeStart })
        : () => this.getTransactionsByAddressFromTronGrid({ address, direction, limit: safeLimit, start: safeStart });
      const fallbackFetch = useTronScanFirst
        ? () => this.getTransactionsByAddressFromTronGrid({ address, direction, limit: safeLimit, start: safeStart })
        : () => this.getTransactionsByAddressFromTronScan({ address, direction, limit: safeLimit, start: safeStart });
      const primaryName = useTronScanFirst ? 'TronScan' : 'TronGrid';
      const fallbackName = useTronScanFirst ? 'TronGrid' : 'TronScan';

      try {
        return await primaryFetch();
      } catch (primaryError) {
        console.error(`${primaryName} failed, trying ${fallbackName} API:`, primaryError.message);
        return await fallbackFetch();
      }
    } catch (error) {
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to get transactions by address: ${error.message}`
      );
    }
  }

  /**
   * Get transactions from TronGrid API
   * Endpoint: GET /v1/accounts/{address}/transactions
   * Note: Uses TRONGRID_API_URL for /v1/ endpoints (not FULL_NODE_URL which may be a self-hosted node)
   */
  async getTransactionsByAddressFromTronGrid({ address, direction, limit, start }) {
    // Use dedicated TronGrid API URL for /v1/ endpoints (self-hosted nodes don't support /v1/)
    const tronGridApiUrl = process.env.TRONGRID_API_URL || 'https://api.trongrid.io';
    const url = new URL(`${tronGridApiUrl}/v1/accounts/${address}/transactions`);

    // Build query parameters
    url.searchParams.append('limit', limit.toString());
    url.searchParams.append('order_by', 'block_timestamp,desc');

    // Direction filtering
    if (direction === 'incoming') {
      url.searchParams.append('only_to', 'true');
    } else if (direction === 'outgoing') {
      url.searchParams.append('only_from', 'true');
    }
    // 'all' - don't add any filter

    // Note: TronGrid uses fingerprint-based pagination, not offset-based
    // For offset simulation, we'd need to fetch and skip, but for simplicity
    // we'll document this limitation and use fingerprint when available

    // Apply rate limiting for external TronGrid API
    const isExternalApi = tronGridApiUrl.includes('trongrid.io') || tronGridApiUrl.includes('tronstack.io');
    if (isExternalApi && this.trongridRateLimiter) {
      await this.trongridRateLimiter.throttle();
    }

    const headers = {
      'Content-Type': 'application/json',
    };
    if (process.env.TRONGRID_API_KEY) {
      headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers,
    });

    // Handle 429 rate limiting response
    if (response.status === 429 && isExternalApi && this.trongridRateLimiter) {
      const body = await response.text();
      this.trongridRateLimiter.handle429(response, body);
      // handle429 throws, so this line is never reached
    }

    if (!response.ok) {
      throw new Error(`TronGrid API error: ${response.status} ${response.statusText}`);
    }

    const responseData = await response.json();

    // Map TronGrid response to normalized format
    const transactions = this.mapTronGridTransactions(responseData.data || []);

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          address,
          direction,
          total: responseData.meta?.page_size || transactions.length,
          returned: transactions.length,
          pagination: {
            start,
            limit,
            fingerprint: responseData.meta?.fingerprint || null,
            note: 'TronGrid uses fingerprint-based pagination. Use fingerprint for next page.'
          },
          transactions,
          source: 'trongrid_api',
          timestamp: new Date().toISOString(),
        }, null, 2),
      }],
    };
  }

  /**
   * Get transactions from TronScan API
   * Endpoint: GET /api/transaction
   */
  async getTransactionsByAddressFromTronScan({ address, direction, limit, start }) {
    // Build TronScan API params based on direction
    const params = {
      sort: '-timestamp',
      limit,
      start,
      count: true,
    };

    if (direction === 'incoming') {
      params.toAddress = address;
    } else if (direction === 'outgoing') {
      params.fromAddress = address;
    } else {
      // 'all' - use address for combined results (matches TronGrid behavior)
      params.address = address;
    }

    // Call TronScan API
    const result = await this.tronscanApiCall({
      endpoint: '/api/transaction',
      params,
    });

    const responseData = JSON.parse(result.content[0].text).result;

    // Map TronScan response to normalized format
    const transactions = this.mapTronScanTransactions(responseData.data || []);

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          address,
          direction,
          total: responseData.total || 0,
          returned: transactions.length,
          pagination: { start, limit },
          transactions,
          source: 'tronscan_api',
          timestamp: new Date().toISOString(),
        }, null, 2),
      }],
    };
  }

  /**
   * Convert hex address to base58 format for consistency with TronScan
   * @param {string} address - Address in hex or base58 format
   * @returns {string} Address in base58 format
   */
  convertToBase58(address) {
    if (!address) return address;
    // If already base58 (starts with T), return as-is
    if (address.startsWith('T')) return address;
    // Convert hex to base58 using TronWeb
    try {
      return this.tronWeb.address.fromHex(address);
    } catch (e) {
      // If conversion fails, return original
      return address;
    }
  }

  /**
   * Map TronGrid transaction format to normalized format
   * @param {Array} transactions - Raw TronGrid transactions
   * @returns {Array} Normalized transactions
   */
  mapTronGridTransactions(transactions) {
    return transactions.map(tx => {
      // Extract from/to from contract data
      const contract = tx.raw_data?.contract?.[0];
      const contractValue = contract?.parameter?.value || {};

      // Get addresses - TronGrid uses different field names depending on contract type
      // TronGrid may return hex format, so convert to base58 for consistency with TronScan
      let from = contractValue.owner_address || tx.raw_data?.contract?.[0]?.parameter?.value?.owner_address;
      let to = contractValue.to_address || contractValue.contract_address || contractValue.receiver_address;

      // Convert hex addresses to base58 format
      from = this.convertToBase58(from);
      to = this.convertToBase58(to);

      // Get contract type - map numeric type to match TronScan format
      const contractType = contract?.type;

      // Get result from ret array
      const result = tx.ret?.[0]?.contractRet || 'UNKNOWN';

      // Determine if confirmed (TronGrid returns confirmed transactions by default)
      const confirmed = true; // TronGrid /v1/ endpoint returns only confirmed by default

      return {
        hash: tx.txID,
        block: tx.blockNumber,
        timestamp: tx.block_timestamp,
        from,
        to,
        type: contractType,
        confirmed,
        result,
      };
    });
  }

  /**
   * Map TronScan transaction format to normalized format
   * @param {Array} transactions - Raw TronScan transactions
   * @returns {Array} Normalized transactions
   */
  mapTronScanTransactions(transactions) {
    return transactions.map(tx => ({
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

  /**
   * Get TRC20 token transfers for an address with optional contract and direction filtering
   * Uses TronGrid as primary source with TronScan fallback
   * @param {Object} params
   * @param {string} params.address - TRON address to query TRC20 transfers for
   * @param {string} params.contract_address - TRC20 contract address to filter (optional)
   * @param {string} params.direction - Filter: "incoming", "outgoing", or "all" (default: "all")
   * @param {number} params.limit - Max transfers to return (default: 20, max: 50)
   * @param {number} params.start - Pagination offset (default: 0)
   */
  async getTRC20TransfersByAddress({ address, contract_address, direction = 'all', limit = 20, start = 0 }) {
    try {
      // Validate and cap limit
      const safeLimit = Math.min(Math.max(1, limit || 20), 50);
      const safeStart = Math.max(0, start || 0);

      // Determine primary and fallback APIs based on PRIMARY_API setting
      const useTronScanFirst = this.isTronScanPrimary();
      const primaryFetch = useTronScanFirst
        ? () => this.getTRC20TransfersFromTronScan({ address, contract_address, direction, limit: safeLimit, start: safeStart })
        : () => this.getTRC20TransfersFromTronGrid({ address, contract_address, direction, limit: safeLimit, start: safeStart });
      const fallbackFetch = useTronScanFirst
        ? () => this.getTRC20TransfersFromTronGrid({ address, contract_address, direction, limit: safeLimit, start: safeStart })
        : () => this.getTRC20TransfersFromTronScan({ address, contract_address, direction, limit: safeLimit, start: safeStart });
      const primaryName = useTronScanFirst ? 'TronScan' : 'TronGrid';
      const fallbackName = useTronScanFirst ? 'TronGrid' : 'TronScan';

      try {
        return await primaryFetch();
      } catch (primaryError) {
        console.error(`${primaryName} failed for TRC20 transfers, trying ${fallbackName} API:`, primaryError.message);
        return await fallbackFetch();
      }
    } catch (error) {
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to get TRC20 transfers by address: ${error.message}`
      );
    }
  }

  /**
   * Get TRC20 transfers from TronGrid API
   * Endpoint: GET /v1/accounts/{address}/transactions/trc20
   * Note: Uses TRONGRID_API_URL for /v1/ endpoints (not FULL_NODE_URL which may be a self-hosted node)
   */
  async getTRC20TransfersFromTronGrid({ address, contract_address, direction, limit, start }) {
    // Use dedicated TronGrid API URL for /v1/ endpoints (self-hosted nodes don't support /v1/)
    const tronGridApiUrl = process.env.TRONGRID_API_URL || 'https://api.trongrid.io';
    const url = new URL(`${tronGridApiUrl}/v1/accounts/${address}/transactions/trc20`);

    // Build query parameters
    url.searchParams.append('limit', limit.toString());
    url.searchParams.append('order_by', 'block_timestamp,desc');

    // Contract address filtering
    if (contract_address) {
      url.searchParams.append('contract_address', contract_address);
    }

    // Direction filtering
    if (direction === 'incoming') {
      url.searchParams.append('only_to', 'true');
    } else if (direction === 'outgoing') {
      url.searchParams.append('only_from', 'true');
    }
    // 'all' - don't add any filter

    // Use cached fingerprint for pagination (if same query params, different page)
    const cacheKey = this.getTRC20CacheKey(address, contract_address, direction);
    const cachedFingerprint = this.trc20FingerprintCache.get(cacheKey);
    if (cachedFingerprint && start > 0) {
      url.searchParams.append('fingerprint', cachedFingerprint);
    }

    // Apply rate limiting for external TronGrid API
    const isExternalApi = tronGridApiUrl.includes('trongrid.io') || tronGridApiUrl.includes('tronstack.io');
    if (isExternalApi && this.trongridRateLimiter) {
      await this.trongridRateLimiter.throttle();
    }

    const headers = {
      'Content-Type': 'application/json',
    };
    if (process.env.TRONGRID_API_KEY) {
      headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers,
    });

    // Handle 429 rate limiting response
    if (response.status === 429 && isExternalApi && this.trongridRateLimiter) {
      const body = await response.text();
      this.trongridRateLimiter.handle429(response, body);
      // handle429 throws, so this line is never reached
    }

    if (!response.ok) {
      throw new Error(`TronGrid API error: ${response.status} ${response.statusText}`);
    }

    const responseData = await response.json();

    // Cache the new fingerprint for subsequent pagination
    if (responseData.meta?.fingerprint) {
      this.trc20FingerprintCache.set(cacheKey, responseData.meta.fingerprint);
    }

    // Map TronGrid response to normalized format
    const transfers = this.mapTronGridTRC20Transfers(responseData.data || []);

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          address,
          contract_address: contract_address || null,
          direction,
          total: responseData.meta?.page_size || transfers.length,
          returned: transfers.length,
          pagination: {
            start,
            limit,
            fingerprint: responseData.meta?.fingerprint || null,
            note: 'TronGrid uses fingerprint-based pagination. Use fingerprint for next page.'
          },
          transfers,
          source: 'trongrid_api',
          timestamp: new Date().toISOString(),
        }, null, 2),
      }],
    };
  }

  /**
   * Get TRC20 transfers from TronScan API
   * Endpoint: GET /api/token_trc20/transfers
   */
  async getTRC20TransfersFromTronScan({ address, contract_address, direction, limit, start }) {
    // Build TronScan API params based on direction
    const params = {
      sort: '-timestamp',
      limit,
      start,
      count: true,
    };

    // Contract address filtering
    if (contract_address) {
      params.contract_address = contract_address;
    }

    // Direction filtering
    if (direction === 'incoming') {
      params.toAddress = address;
    } else if (direction === 'outgoing') {
      params.fromAddress = address;
    } else {
      // 'all' - use relatedAddress for combined results
      params.relatedAddress = address;
    }

    // Call TronScan API
    const result = await this.tronscanApiCall({
      endpoint: '/api/token_trc20/transfers',
      params,
    });

    const responseData = JSON.parse(result.content[0].text).result;

    // Map TronScan response to normalized format
    const transfers = this.mapTronScanTRC20Transfers(responseData.token_transfers || []);

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          address,
          contract_address: contract_address || null,
          direction,
          total: responseData.total || 0,
          returned: transfers.length,
          pagination: { start, limit },
          transfers,
          source: 'tronscan_api',
          timestamp: new Date().toISOString(),
        }, null, 2),
      }],
    };
  }

  /**
   * Map TronGrid TRC20 transfer format to normalized format
   * @param {Array} transfers - Raw TronGrid TRC20 transfers
   * @returns {Array} Normalized transfers
   */
  mapTronGridTRC20Transfers(transfers) {
    return transfers.map(tx => ({
      hash: tx.transaction_id,
      block: tx.block_timestamp ? null : null, // TronGrid doesn't return block number directly
      timestamp: tx.block_timestamp,
      from: tx.from,
      to: tx.to,
      value: tx.value,
      tokenSymbol: tx.token_info?.symbol || null,
      tokenAddress: tx.token_info?.address || null,
      tokenDecimals: tx.token_info?.decimals || null,
      tokenName: tx.token_info?.name || null,
      confirmed: true, // TronGrid /v1/ endpoint returns only confirmed by default
      result: tx.type || 'Transfer',
    }));
  }

  /**
   * Map TronScan TRC20 transfer format to normalized format
   * @param {Array} transfers - Raw TronScan TRC20 transfers
   * @returns {Array} Normalized transfers
   */
  mapTronScanTRC20Transfers(transfers) {
    return transfers.map(tx => ({
      hash: tx.transaction_id,
      block: tx.block || null,
      timestamp: tx.block_ts,
      from: tx.from_address,
      to: tx.to_address,
      value: tx.quant,
      tokenSymbol: tx.tokenInfo?.tokenAbbr || null,
      tokenAddress: tx.tokenInfo?.tokenId || tx.contract_address || null,
      tokenDecimals: tx.tokenInfo?.tokenDecimal || null,
      tokenName: tx.tokenInfo?.tokenName || null,
      confirmed: tx.confirmed !== false, // Default to true if not specified
      result: tx.finalResult || 'SUCCESS',
    }));
  }

  /**
   * Get block by number or get current block
   * @param {Object} params
   * @param {number} params.blockNumber - Block number to fetch
   * @param {boolean} params.summary - Return summary only (default: true)
   * @param {boolean} params.includeTransactions - Include transactions in response (default: false)
   * @param {number} params.transactionLimit - Limit number of transactions (default: 10)
   * @param {boolean} params.saveToFile - Save full block to file (default: false)
   * @param {boolean} params.fullResponse - Return full response without limits (default: false)
   */
  async getBlock({ 
    blockNumber, 
    summary = true, 
    includeTransactions = false, 
    transactionLimit = 10,
    saveToFile = false,
    fullResponse = false 
  }) {
    try {
      let block;
      let source;
      
      // First try to get from local node
      try {
        block = blockNumber 
          ? await this.tronWeb.trx.getBlock(blockNumber)
          : await this.tronWeb.trx.getCurrentBlock();
        source = 'tronweb_node';
      } catch (nodeError) {
        console.error('Local node failed, trying TronGrid API:', nodeError.message);
        
        // Fallback to TronGrid API
        try {
          const tronGridUrl = 'https://api.trongrid.io';
          const endpoint = blockNumber ? `/wallet/getblockbynum` : `/wallet/getnowblock`;
          const body = blockNumber ? { num: blockNumber } : {};

          // Apply rate limiting for TronGrid API
          if (this.trongridRateLimiter) {
            await this.trongridRateLimiter.throttle();
          }

          const response = await fetch(`${tronGridUrl}${endpoint}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY || ''
            },
            body: JSON.stringify(body)
          });

          // Handle 429 rate limiting response
          if (response.status === 429 && this.trongridRateLimiter) {
            const responseBody = await response.text();
            this.trongridRateLimiter.handle429(response, responseBody);
            // handle429 throws, so this line is never reached
          }

          if (!response.ok) {
            throw new Error(`TronGrid API error: ${response.status} ${response.statusText}`);
          }

          block = await response.json();
          source = 'trongrid_api';
        } catch (trongridError) {
          // Last fallback: try TronScan API
          block = blockNumber 
            ? await this.tronScanAPI.getBlock(blockNumber)
            : await this.tronScanAPI.getCurrentBlock();
          source = 'tronscan_api';
        }
      }
      
      // If full response requested, return as before
      if (fullResponse) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(block, null, 2),
            },
          ],
        };
      }
      
      // Process block for summary/limited response
      const processedBlock = await this.processBlockData(block, {
        summary,
        includeTransactions,
        transactionLimit,
        saveToFile,
        source
      });
      
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(processedBlock, null, 2),
          },
        ],
      };
    } catch (error) {
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to get block: ${error.message}`
      );
    }
  }

  /**
   * Process block data according to options
   */
  async processBlockData(block, options) {
    const { summary, includeTransactions, transactionLimit, saveToFile, source } = options;
    
    // Calculate sizes
    const fullBlockJson = JSON.stringify(block);
    const fullSizeBytes = Buffer.byteLength(fullBlockJson);
    const estimatedTokens = Math.ceil(fullSizeBytes / 4); // Rough estimate: 1 token ≈ 4 bytes
    const transactionCount = block.transactions ? block.transactions.length : 0;
    
    // Create summary response
    let result = {
      block_header: block.block_header,
      blockID: block.blockID,
      block_number: block.block_header?.raw_data?.number,
      timestamp: block.block_header?.raw_data?.timestamp,
      witness_address: block.block_header?.raw_data?.witness_address,
      transaction_count: transactionCount,
      size_info: {
        full_size_bytes: fullSizeBytes,
        estimated_tokens: estimatedTokens,
        exceeds_limit: estimatedTokens > 25000
      },
      source
    };
    
    // Include limited transactions if requested
    if (includeTransactions && block.transactions && block.transactions.length > 0) {
      result.transactions = block.transactions.slice(0, transactionLimit);
      result.transactions_info = {
        included: Math.min(transactionLimit, transactionCount),
        total: transactionCount,
        limited: transactionCount > transactionLimit
      };
    }
    
    // Save to file if requested
    if (saveToFile) {
      const filePath = await this.saveBlockToFile(block, block.block_header?.raw_data?.number);
      result.full_data_file = filePath;
      result.file_info = {
        path: filePath,
        size_mb: (fullSizeBytes / 1024 / 1024).toFixed(2),
        note: 'Full block data saved to file'
      };
    }
    
    // Add helper information
    if (!summary) {
      result.help = {
        message: 'Block data was limited to prevent token overflow',
        options: {
          fullResponse: 'Set to true to get complete block data (may exceed token limit)',
          saveToFile: 'Set to true to save full block to file',
          includeTransactions: 'Set to true to include transactions',
          transactionLimit: `Increase to get more transactions (current: ${transactionLimit})`
        }
      };
    }
    
    return result;
  }

  /**
   * Save block data to file
   */
  async saveBlockToFile(block, blockNumber) {
    const tempDir = '/tmp/tron-blocks';
    
    // Create directory if it doesn't exist
    try {
      await fs.mkdir(tempDir, { recursive: true });
    } catch (error) {
      console.error('Failed to create temp directory:', error);
    }
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `block_${blockNumber || 'latest'}_${timestamp}.json`;
    const filePath = path.join(tempDir, filename);
    
    await fs.writeFile(filePath, JSON.stringify(block, null, 2));
    
    return filePath;
  }

  /**
   * Get current block number
   */
  async getCurrentBlockNumber() {
    try {
      // Try TronWeb first
      try {
        const block = await this.tronWeb.trx.getCurrentBlock();
        const blockNumber = block.block_header.raw_data.number;
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                current_block_number: blockNumber,
                timestamp: new Date().toISOString(),
                source: 'tronweb'
              }, null, 2),
            },
          ],
        };
      } catch (nodeError) {
        console.error('TronWeb failed, trying TronGrid API:', nodeError.message);
        
        // Fallback to TronGrid API
        const tronGridUrl = process.env.FULL_NODE_URL || 'https://api.trongrid.io';

        // Apply rate limiting for external TronGrid API
        const isExternalApi = tronGridUrl.includes('trongrid.io') || tronGridUrl.includes('tronstack.io');
        if (isExternalApi && this.trongridRateLimiter) {
          await this.trongridRateLimiter.throttle();
        }

        const headers = {
          'Content-Type': 'application/json',
        };

        // Add API key if available
        if (process.env.TRONGRID_API_KEY) {
          headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
        }

        const response = await fetch(`${tronGridUrl}/wallet/getnowblock`, {
          method: 'POST',
          headers,
          body: JSON.stringify({})
        });

        // Handle 429 rate limiting response
        if (response.status === 429 && isExternalApi && this.trongridRateLimiter) {
          const body = await response.text();
          this.trongridRateLimiter.handle429(response, body);
          // handle429 throws, so this line is never reached
        }

        if (!response.ok) {
          throw new Error(`TronGrid API error: ${response.status} ${response.statusText}`);
        }

        const block = await response.json();
        const blockNumber = block.block_header?.raw_data?.number;
        
        if (!blockNumber) {
          throw new Error('Unable to extract block number from response');
        }
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                current_block_number: blockNumber,
                timestamp: new Date().toISOString(),
                source: 'trongrid_api'
              }, null, 2),
            },
          ],
        };
      }
    } catch (error) {
      // Last fallback: try TronScan API
      try {
        const block = await this.tronScanAPI.getCurrentBlock();
        const blockNumber = block.number || block.block_header?.raw_data?.number;
        
        if (!blockNumber) {
          throw new Error('Unable to extract block number from TronScan response');
        }
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                current_block_number: blockNumber,
                timestamp: new Date().toISOString(),
                source: 'tronscan_api'
              }, null, 2),
            },
          ],
        };
      } catch (scanError) {
        throw new McpError(
          ErrorCode.InternalError,
          `Failed to get current block number from all sources: ${error.message}`
        );
      }
    }
  }
}