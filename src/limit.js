'use strict';
/** นับครั้งต่อช่วงเวลาแบบง่าย ๆ (fixed window) */
class Limiter {
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
    this.map = new Map();
    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.map) if (now > v.reset) this.map.delete(k);
    }, Math.max(windowMs, 60e3)).unref();
  }
  /** คืน true ถ้ายังไม่เกินโควตา */
  hit(key) {
    const now = Date.now();
    let v = this.map.get(key);
    if (!v || now > v.reset) { v = { n: 0, reset: now + this.windowMs }; this.map.set(key, v); }
    v.n++;
    return v.n <= this.max;
  }
}
module.exports = { Limiter };
