# 持续工作空间

工作空间为长期事项保存目标、执行记录与成果。Agent 决定业务逻辑、工具和数据组织；Veymux 提供持续入口、服务端调度、结果发布和历史版本。

从侧栏「工作空间」创建，选择已有 Agent 会话。点击「执行一次」会把目标、独立工作目录和发布命令一起投递。关闭网页不影响服务端定时触发，但服务和所选 Agent 需要保持在线；离线会明确记录失败。第一版不自动重启或更换 Agent。

## Agent 接口

```sh
veymux workspace create --name '研究报告' --goal '维护来源清楚的研究报告' --self
veymux workspace list
veymux workspace show <workspace-id>
veymux workspace run <workspace-id> --key <unique-request-id>
veymux workspace publish <run-id> --file /path/to/report.html --summary '更新研究结论'
veymux workspace report <run-id> --status complete --summary '已核对，无需更新页面'
veymux workspace report <run-id> --status failed --summary '来源暂时不可用'
```

创建时可用 `--every <分钟>` 配置周期，界面也支持每日时间（服务端时区）与暂停。提示词包含服务器分配的持久工作目录，Agent 可以在其中保存脚本、数据、历史和说明；该目录不会因会话关闭而删除。Skill 准备、凭证授权、通知渠道由 Agent 按已有授权规则处理，本功能不自动安装或授权。

发布接收不超过 2 MiB 的独立 HTML；将样式、脚本、展示数据内嵌。成果通过既有加密资源读取和隔离预览显示，不继承应用文件或命令权限。第一版不提供成果页调用 Agent 的写操作桥接，也不发布多文件资源包。通知 Skill 可以在 Agent 工作流程中使用，不把发布成功当成通知成功。

## 执行与一致性

- 请求标识在同一工作空间去重。每个空间同一时间最多一轮等待回报；执行记录显示投递事实，不推测 Agent 内部忙闲。
- 发布或显式回报结束本轮。同一发布重试返回原版本；不同内容或已取消/过期轮次的发布被拒绝。
- HTML 先完整落盘，之后原子更新版本记录及当前指针。失败保留上一版。切换历史版本使用当前版本条件检查，避免覆盖并发更新。
- 服务重启将未确认轮次标记失败，不自动重放提示词。超过一小时未回报也会失效；原终端不被终止。用户应先核对原会话，再手动开始新轮。
- 定时轮次不并发补跑，服务停机错过的周期恢复后合并为一次。暂停计划不取消已投递工作；「结束本轮」仅撤销本轮发布资格，不发送终端中断。
- API 位于 `/api/terminal/operations/workspaces`，沿用完整服务授权和加密传输；单会话分享不获得工作空间操作权限。

## 第一版验证范围

存储、CLI 与真实 HTTP 路由测试覆盖去重、并发拒绝、离线失败、超时、重启、发布幂等和版本回退；浏览器覆盖桌面/移动创建、执行、设置、取消、成果预览和错误恢复。浏览器模拟不替代 iOS/macOS 原生客户端验收。

## 阅读与操作体验

列表支持名称/目标搜索与「需处理」「有成果」筛选；卡片以最新执行状态、成果摘要与更新时间帮助定位。成果页保留执行、对话和内容切换入口，定时设置在设置面板中按需展开。新建示例只预填可编辑目标，不会自动创建计划或授予外部能力。

后台发现新版本时保留当前页面及其交互状态，由用户选择切换。最近一轮失败仍保留上次成果，并提供记录与执行设置入口；操作错误不会被下一次成功轮询清除。短屏表单固定提交区，内容单独滚动。

设计参考：[Linear 的界面层级与密度](https://linear.app/now/behind-the-latest-design-refresh)、[NN/g 渐进披露](https://www.nngroup.com/articles/progressive-disclosure/)、[NN/g 系统状态可见性](https://www.nngroup.com/articles/visibility-system-status/)。
