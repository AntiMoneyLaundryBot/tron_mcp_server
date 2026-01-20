/**
 * Rate Limiter for API calls
 * Provides proactive throttling and reactive cooldown after 429 errors
 */

export class RateLimiter {
  /**
   * Create a new RateLimiter instance
   * @param {string} name - Name of the API (for logging)
   * @param {number} rateLimit - Maximum calls per second (default: 3)
   */
  constructor(name, rateLimit = 3) {
    this.name = name;
    this.rateLimit = rateLimit;           // hits per second
    this.callTimestamps = [];             // rolling window of call times
    this.blockedUntil = null;             // timestamp when 429 cooldown ends
    this.cooldownPeriod = 30000;          // 30 seconds default cooldown after 429
  }

  /**
   * Check if currently in 429 cooldown period
   * @returns {boolean} True if blocked
   */
  isBlocked() {
    if (!this.blockedUntil) return false;
    if (Date.now() >= this.blockedUntil) {
      this.blockedUntil = null;
      return false;
    }
    return true;
  }

  /**
   * Get remaining cooldown time in milliseconds
   * @returns {number} Remaining time in ms, or 0 if not blocked
   */
  getRemainingCooldown() {
    if (!this.blockedUntil) return 0;
    return Math.max(0, this.blockedUntil - Date.now());
  }

  /**
   * Manually block the API for a specified duration
   * @param {number} duration - Duration in milliseconds (default: cooldownPeriod)
   */
  block(duration = null) {
    const cooldown = duration || this.cooldownPeriod;
    this.blockedUntil = Date.now() + cooldown;
    const seconds = Math.ceil(cooldown / 1000);
    console.error(`[RateLimiter] ${this.name} blocked for ${seconds}s due to 429`);
  }

  /**
   * Calculate the delay required before the next call can be made
   * @returns {number} Required delay in milliseconds
   */
  getRequiredDelay() {
    const now = Date.now();
    const windowStart = now - 1000; // 1 second window

    // Remove old timestamps outside the window
    this.callTimestamps = this.callTimestamps.filter(t => t > windowStart);

    // If under limit, no delay needed
    if (this.callTimestamps.length < this.rateLimit) {
      return 0;
    }

    // Calculate delay: wait until oldest call exits the window
    const oldestInWindow = this.callTimestamps[0];
    return Math.max(0, oldestInWindow + 1000 - now + 10); // +10ms buffer
  }

  /**
   * Wait if necessary and record the call timestamp
   * Throws an error if the API is blocked due to 429
   * @returns {Promise<void>}
   * @throws {Error} If API is blocked due to 429 cooldown
   */
  async throttle() {
    // Check if blocked due to 429
    if (this.isBlocked()) {
      const waitTime = this.getRemainingCooldown();
      throw new Error(
        `${this.name} API is rate limited. Please wait ${Math.ceil(waitTime / 1000)} seconds.`
      );
    }

    // Calculate and apply delay if needed
    const delay = this.getRequiredDelay();
    if (delay > 0) {
      console.error(`[RateLimiter] ${this.name} throttling for ${delay}ms`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }

    // Record this call
    this.callTimestamps.push(Date.now());
  }

  /**
   * Parse cooldown period from 429 response
   * @param {Response} response - fetch Response object
   * @param {Object|string} body - parsed response body (if available)
   * @returns {number} cooldown in milliseconds
   */
  parseCooldownFromResponse(response, body = null) {
    // Try Retry-After header first
    const retryAfter = response?.headers?.get?.('Retry-After');
    if (retryAfter) {
      const seconds = parseInt(retryAfter, 10);
      if (!isNaN(seconds)) {
        return seconds * 1000;
      }
      // Could be HTTP date - try parsing
      const date = new Date(retryAfter);
      if (!isNaN(date.getTime())) {
        return Math.max(0, date.getTime() - Date.now());
      }
    }

    // Try parsing from error body (common patterns)
    if (body) {
      const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);

      // TronGrid specific: "suspended for 5 s" or "suspended for 5s"
      const trongridMatch = bodyStr.match(/suspended\s+for\s+(\d+)\s*s/i);
      if (trongridMatch) {
        return parseInt(trongridMatch[1], 10) * 1000;
      }

      // Generic patterns: "try again in 30 seconds" or "wait 60s" or "retry after 15 seconds"
      const genericMatch = bodyStr.match(/(?:try again in|wait|retry after)\s*(\d+)\s*(?:seconds?|s)/i);
      if (genericMatch) {
        return parseInt(genericMatch[1], 10) * 1000;
      }
    }

    // Default to cooldownPeriod (30 seconds)
    return this.cooldownPeriod;
  }

  /**
   * Handle a 429 response - block the API and throw an error
   * @param {Response} response - fetch Response object (optional)
   * @param {Object|string} body - parsed response body (optional)
   * @throws {Error} Always throws with rate limit message
   */
  handle429(response = null, body = null) {
    const cooldown = this.parseCooldownFromResponse(response, body);
    this.blockedUntil = Date.now() + cooldown;
    const seconds = Math.ceil(cooldown / 1000);
    console.error(`[RateLimiter] ${this.name} blocked for ${seconds}s due to 429`);
    throw new Error(
      `${this.name} API returned 429 (rate limited). All requests blocked for ${seconds} seconds. Please wait before retrying.`
    );
  }

  /**
   * Get current rate limiter status for debugging
   * @returns {Object} Status information
   */
  getStatus() {
    const now = Date.now();
    const windowStart = now - 1000;
    const callsInWindow = this.callTimestamps.filter(t => t > windowStart).length;

    return {
      name: this.name,
      rateLimit: this.rateLimit,
      callsInLastSecond: callsInWindow,
      isBlocked: this.isBlocked(),
      remainingCooldown: this.getRemainingCooldown(),
      blockedUntil: this.blockedUntil ? new Date(this.blockedUntil).toISOString() : null,
    };
  }

  /**
   * Reset the rate limiter state (useful for testing)
   */
  reset() {
    this.callTimestamps = [];
    this.blockedUntil = null;
  }
}
