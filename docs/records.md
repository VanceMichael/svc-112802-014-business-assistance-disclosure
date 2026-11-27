# 来源资料

每个资料类型对应 `fixtures/` 下同名的 UTF-8 JSON 文件。顶层是记录数组，`id` 是这份来源资料内的行号。
文件中的时间字符串如果含 `Z` 则使用 UTC，其他完整时刻含本地偏移。资料保留各来源分别报告的事实，某个来源版本可能先于另一个来源取得。
不同来源的业务字段按下表对应。空值表示该记录未提供该字段。

| 文件 | 字段说明 |
| --- | --- |
| `ticket.json` | business 表示同一法人，contact 表示被授权的实际联系人，branch 是拟协调事项的标签。confirmedMatter 是请求方已确认归并的事项号。 |
| `exhibit.json` | scope 列出提交人同意送到的机构，factKey 是所证明的具体业务问题 |
| `work.json` | acceptance 表示机构对事项的回执，needs 是可答复所需事实类型 |
| `reply.json` | uses 是机构在回函中引用的材料编号，audience 是回函获准发布的人。sentAt、receivedAt 分别来自发件和收件侧。 |
