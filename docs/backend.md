# 会客厅后端：限界材料与联合办理

后端只使用 Node.js 标准库。领域规则在 `lib/engine/`，HTTP 适配在 `lib/http/`，
两者不互相反向依赖：引擎不知道 HTTP 存在，HTTP 只做身份头解析和错误码映射。

## 角色与身份

| 角色 | 身份头 / actor | 能做什么 |
| --- | --- | --- |
| 窗口 desk | `{ kind: 'desk' }` | 登记来件、分件交办、处置受限材料、复核发布答复、销号审核 |
| 企业联系人 contact | `{ kind: 'contact', contactId }` | 确认归并、提交/补料、收回授权、查自己回执、提异议、核对销号 |
| 承办机构 agency | `{ kind: 'agency', agencyId, assigneeId }` | 看对本机构生效的材料、接办/报结、起草签发反馈 |

## 实体与边界

- **ticket 来件**：窗口登记的每份线下笔录/网上诉求一张凭证，归属某个联系人。
- **matter 事项**：一份来件先对应一个事项；只有双方联系人各自确认后，来件才能归并到同一事项。
  企业编号（businessId）不产生任何互看或归并效果。
- **exhibit 材料版本**：挂在来件下，同一 `factKey` 多版本递增。`scope` 是提交人授权的机构列表，
  窗口 `desk` 恒可见。新版本不自动继承旧版本的授权。
- **grant 授权记录**：追加授权 `authorize`、收回 `revoke`、摘要 `summary`、无法办理 `unhandlable`，全部留痕。
- **work 分件**：事项拆给机构的承办单元，带 `needs` 工作范围、版本快照（接办/报结依据）和处置记录。
- **tenure 在任区间**：承办人交接表达为旧区间截止、新区间开始，是判定反馈签发是否有效的唯一依据。
- **reply 答复**：draft → issued → published；收回授权触发 `recheck` 或内容冻结 `frozenAfterRevoke`。
- **ledger 披露台账**：材料被实际读取或随答复发出的事实，授权收回不删除。

## 关键规则的落点

1. **归并不扩权**：`contactView` 只汇总联系人自己来件下的材料；机构视图按 `scope` + 收回记录过滤；
   联系人视图里的分件步骤提示按本人材料事实裁剪，不出现他人材料的事实名。
2. **restricted ≠ missing**：`analyzeNeeds` 三态——`provided`（可披露）、`restricted`（已提交但不能对该机构披露）、
   `missing`（全事项没有）。restricted 不计企业欠件，只能由窗口走授权/摘要/无法办理三种处置。
3. **版本生效**：接办、报结、签发、发布四个闸门都只认当时对该机构生效的版本，并保存版本快照。
4. **授权收回**：下载立即停止（`openExhibit` 抛 `EXHIBIT_WITHDRAWN`）；已发布答复保留披露事实并冻结再利用；
   未发布且依赖被撤材料的答复退回 `recheck`，重审必须去掉被撤材料；其他机构不受影响。
5. **交接有效性**：反馈签发时刻的在任承办人必须与作者一致，旧人晚到的未签反馈不予采纳；
   在任内已签发的反馈交接后仍可由窗口发布。
6. **补料路由**：补料按分件 `needs` 路由到实际接手承办人，`receivable` 单独标记授权状态，不扩大可阅范围。
7. **销号与异议**：所有分件 `closed` 或 `unhandlable` 且异议清零，经事项联系人核对才销号；
   异议只重开对应分件及其答复，无关机构结果继续有效。

## HTTP 接口

身份经请求头传递：`X-Actor-Kind`、`X-Actor-Id`、`X-Assignee-Id`，可选 `X-At` 语义通过各接口 body/query 的 `at` 表达。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/tickets` | 窗口登记来件 |
| POST | `/api/tickets/:id/links` | 联系人确认与另一来件归并（双向确认才生效） |
| POST | `/api/exhibits` | 联系人提交/修订材料，返回补料路由 |
| POST | `/api/exhibits/:id/authorizations` | 窗口登记企业追加授权 |
| POST | `/api/exhibits/:id/revocations` | 收回对某机构授权，返回在途答复影响 |
| POST | `/api/exhibits/:id/summaries` | 提供可披露摘要 |
| POST | `/api/exhibits/:id/unhandlable` | 认定该段无法办理 |
| GET | `/api/exhibits/:id?at=` | 机构读取材料（过披露闸门，记台账） |
| POST | `/api/works` | 分件交办 |
| POST | `/api/works/:id/handoff` | 承办人交接 |
| GET | `/api/works/:id/needs?at=` | 证据三态分析 |
| POST | `/api/works/:id/dispositions` | 受限材料处置 |
| POST | `/api/works/:id/accept` `/close` `/unhandlable` | 接办 / 报结 / 认定无法办理 |
| GET | `/api/works/:id/view` | 机构视角案卷 |
| POST | `/api/works/:id/objections` `/objections/resolve` | 异议重开 / 处理 |
| POST | `/api/replies` | 起草反馈 |
| POST | `/api/replies/:id/issue` `/publish` `/reissue` | 签发 / 窗口发布 / 重审重拟 |
| GET | `/api/receipts/:id?at=` | 凭原回执查询（窗口返回全事项，联系人返回裁剪视图） |
| POST | `/api/matters/:id/close-request` `/close` | 销号前置检查 / 联系人核对销号 |

领域错误统一返回 `{ error: { code, message, details } }`，常见映射：403 越权/授权收回、404 不存在、
409 状态冲突、422 证据或引用不满足闸门。

## 本地运行

```shell
npm test          # 34 项领域与 HTTP 测试
npm start         # 从 fixtures 装载案卷并启动 HTTP 服务（PORT 可覆盖默认 8080）
npm run records -- reply RP-5   # 原始来源资料检索
node lib/demo.mjs # 端到端演示：归并、限界分件、收回、交接、异议到销号
```
