# 企业服务会客厅的限界材料与联合答复

会客厅的模拟来件涉及同一企业内不同业务联系人和多个协作机构，材料内容均用虚构编号。

## 本地运行

运行环境使用 Node.js 22.23.4。程序只使用 Node.js 标准库。

```shell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm start                       # 启动会客厅 HTTP 后端，默认 8080，fixtures 自动装载
npm run demo                    # 领域引擎端到端演示：归并、限界分件、收回、交接、异议、销号
npm run records -- reply RP-1   # 原始来源资料检索
```

检索命令读取对应来源的合成资料，返回原始 JSON 记录。省略最后一个参数可查看该资料类型的全部记录。

## 后端结构

- `lib/engine/`：与传输无关的领域引擎（来件归并、材料授权、分件交办、答复闸门、查询销号）
- `lib/http/`：纯标准库 HTTP 适配，身份经 `X-Actor-Kind` / `X-Actor-Id` / `X-Assignee-Id` 请求头传递
- `lib/demo.mjs`：不经过 HTTP 的完整业务轨迹演示
- `test/`：34 项测试，覆盖每条限界与办理规则及一条完整 HTTP 流程

[来源资料字段](docs/records.md)
[后端设计与接口](docs/backend.md)
