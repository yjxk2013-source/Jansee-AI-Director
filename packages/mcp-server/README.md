# 简兮·JANSEE MCP Server 连接器（WorkBuddy / TraeCode 上架说明）

## 1. 接入端点（Endpoints）
- **Streamable HTTP Endpoint**：`https://jansee.cn/mcp`（或独立端口 `http://<host>:4200/mcp`）
- **SSE Endpoint**：`https://jansee.cn/sse`
- **OAuth 2.0 授权地址（Authorization URL）**：`https://jansee.cn/oauth/authorize`
- **OAuth 2.0 令牌地址（Token URL）**：`https://jansee.cn/oauth/token`

## 2. 暴露的 MCP 工具（4 个）
1. `jansee_upload_asset`：上传本地/远程图片或视频素材至 COS，返回 `assetId`。
2. `jansee_create_video`：传入 `assetIds` 与创作意图，调用 AI 导演规划并提交出片任务。
3. `jansee_get_job_status`：查询任务进度，完成后返回成片直链及商业交付五件套。
4. `jansee_create_payment_qr`：创建订单并返回 `opcpay` 扫码支付二维码链接。

## 3. 环境变量
| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `MCP_PORT` | `4200` | MCP Server 监听端口 |
| `JANSEE_API_BASE` | `https://jansee.cn` | 简兮后端 API 基地址 |
| `OAUTH_ALLOWED_REDIRECT_PREFIXES` | 空（不限制） | 可选，逗号分隔的允许回调地址前缀 |

## 4. 本地构建与测试
```bash
npm run build --workspace=packages/mcp-server
npm run test --workspace=packages/mcp-server
```
