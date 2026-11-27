# 企业服务会客厅的限界材料与联合答复

会客厅的模拟来件涉及同一企业内不同业务联系人和多个协作机构，材料内容均用虚构编号。

## 本地运行

运行环境使用 Node.js 22.23.4。程序只使用 Node.js 标准库。

```shell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run records -- reply RP-1
```

检索命令读取对应来源的合成资料，返回原始 JSON 记录。省略最后一个参数可查看该资料类型的全部记录。

[来源资料字段](docs/records.md)
