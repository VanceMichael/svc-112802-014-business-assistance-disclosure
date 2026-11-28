/**
 * 领域错误：所有违反会客厅办理规则的操作都抛出 DomainError，
 * code 供 HTTP 层映射状态码，details 携带可安全回传给调用方的事实。
 */
export class DomainError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what, id) =>
  new DomainError('NOT_FOUND', `${what}不存在：${id}`, { id });

export const denied = (code, message, details = {}) =>
  new DomainError(code, message, details);
