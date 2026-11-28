/** 把 ISO 字符串或毫秒数统一成毫秒时间；空值返回 null。 */
export function toTime(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new TypeError(`无法解析的时间：${value}`);
  }
  return parsed;
}

/** 比较用时刻：显式给定则用给定值，否则取当前时刻。 */
export function atOrNow(value) {
  const t = toTime(value);
  return t === null ? Date.now() : t;
}
