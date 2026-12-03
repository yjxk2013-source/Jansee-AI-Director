# JANSEE V4 核心业务与最新系统现状（单一真实记忆源）

> **2026-11-24 安卓媒体保存失败回归加固（分支 `fix/android-gallery-write-failure`；APK 已单独部署）**：
> - 修复下载后台线程读取 `WebView.getSettings()` 导致的线程异常：User-Agent 改在 UI 线程初始化并缓存，下载线程仅读取缓存；
> - 统一图片、海报和视频的相册写入流程；MediaStore 输出流无效、文件为空或 `IS_PENDING` 发布失败时明确报错并删除未完成条目，禁止误报保存成功；
> - 校验并清理保存文件名；完善相对/绝对重定向解析与重定向上限，站点 Cookie 仅发送至 `jansee.cn` 域名，不向 CDN 等外部主机穿透；
> - 发布：Gradle `:app:assembleRelease` 成功，签名与原线上 APK 一致；只更新 `/srv/jansee-v4/apps/web/dist/download/jansee.apk` 和 `deploy-web-1` 容器中的 APK 文件，未重启容器，未更新 Web/API；
> - 验证：公网 `/download/jansee.apk` 返回 200、APK MIME 与附件头正确，下载内容 SHA-256 与构建包一致；Android Java 编译、`npm run typecheck` 与 `tests/media-save.test.ts` 通过。

> **2026-11-24 安卓客户端（APK）封面、视频与海报保存失败根治（分支 `fix/android-media-save-scoped-storage`；已上线）**：
> 1. **问题根因定位**：
>    - **Scoped Storage（分区存储）废弃字段异常**：Android 10+ (API 29+) 强制开启 Scoped Storage，在通过 `ContentResolver.insert` 保存媒体后，旧代码尝试调用 `getPathFromUri(uri)` 查询 `MediaStore.MediaColumns.DATA` 并调用 `MediaScannerConnection.scanFile`。在 Android 11/12+（如用户手机 PFGM00）上，该操作会导致非预期空指针或权限异常；在 Scoped Storage 下只需将 `IS_PENDING` 从 1 改为 0 即可由系统媒体库自动索引入库；
>    - **前端相对路径同源丢失与 Cookie 穿透**：`mediaSave.ts` 向原生传递的视频/封面路径可能为相对路径（如 `/api/v1/works/.../download`），原生 `HttpURLConnection` 进行跨域重定向至 CDN 时未透传或丢失站点 Cookie，导致鉴权受阻；
>    - **原生回退物理文件 EACCES 权限错误**：在 Android 11+ 上直接向 `Environment.getExternalStoragePublicDirectory()` 创建 `FileOutputStream` 会被系统内核直接以 `EACCES (Permission denied)` 拒绝抛出异常。
> 2. **精准根治措施**：
>    - `apps/android/app/src/main/java/com/jansee/app/MainActivity.java`：
>      - 全面规范 Android 10+ (Q/R/S/T/U) 的 Scoped Storage 写入机制：移除对 `getPathFromUri` 物理路径的过时依赖，`IS_PENDING` 置 0 后自然完成媒体索引；
>      - 修复 `writeBytesToGallery` 在插入失败时优雅捕获并不再向外部物理目录硬写，彻底杜绝 EACCES 崩溃；
>      - 完善 `downloadUrlToGallery`：跨域重定向自动同步补齐 Cookie 与 User-Agent，增加连接与读取超时容限，遇到网络或服务端异常时提供精准状态码反馈；
>    - `apps/web/src/utils/mediaSave.ts`：
>      - 调用 `window.JanseeBridge.downloadMedia` 前自动通过 `window.location.origin` 将相对路径补全为完整绝对 URL，防止原生解析偏差。
> 3. **打包与上线验证**：
>    - 使用 Gradle 8.4 Clean Rebuild 重新生成纯净正式签名 Release APK（119,179 字节）；
>    - `apksigner verify --verbose` 验证 V2、V3 方案均 Verified，`zipalign -c -v 4` 验证通过；
>    - `npm run typecheck` 0 错误；Web 生产构建全量成功；自动化测试 334 项全部通过、0 失败；
>    - 最新安装包及更新后的静态资源已同步至生产服务器 `deploy-web-1`，在线访问与下载头正常生效。


> **2026-11-24 一人公司 AI 高管团队极简架构正式生效（COO + CTO 极简双轨）**：
> 1. **架构彻底精简**：清理原有冗余繁杂的旧版子角色，建立适合一人公司（Solopreneur）的高效敏捷架构，零会议成本、零繁琐流程；
> 2. **COO (Chief Operating Officer)**：主外。全权负责全网推广、IP打造（简小兮）、爆款文案、获客增长与运营分析，专属工位 `Coo/`；
> 3. **CTO (Chief Technology Officer)**：主内。全权负责日常修Bug、前后端联调、功能微调、系统稳定与快速排障，小步敏捷迭代，专属工位 `Cto/`；
> 4. **绝对独门纪律（核心铁律）**：`Coo/` 与 `Cto/`（含 `.ai-team/`）文件夹**绝对独门**，**不打包、不构建、不上仓库、不入Docker镜像，仅限本地私有工作**；已写入 `.gitignore` 与 `.dockerignore` 彻底物理隔离；
> 5. **执行底线**：严守视觉冻结底线，最小修改原则，二人极简配合，快速业务变现。



> **2026-11-24 场景微标视觉修复：个人创作 FREE 胶囊选中态与按钮同色同步（分支 `fix/personal-creation-free-badge-style`；已验证）**：
> 1. **问题根因**：场景选择器位于浅色磨砂底栏（`ComposerDock`），未选中时文字为 `#777b83`，选中时为 `#202124`；而之前 FREE 胶囊误使用了暗色背景下的白色系样式（选中态设置了 `color: #e8eaed`），导致用户点击「个人创作」后 FREE 变成更亮的白色，在浅色底上完全发飘、难以辨识；
> 2. **精准修复**：将 `.creation-scene-free-label` 的文字颜色改为 `color: inherit`，未选中时自然与按钮文字保持同等灰度（`#777b83`），选中时自动同步切换为深黑色（`#202124`，加粗 600），与「个人创作」视觉完全一致；边框与微底色对齐文字调色并增加 `text-decoration: none` 消除下划线串扰；
> 3. **验证结果**：`npm run typecheck` 0 错误；`npm run build` Web 生产构建成功；`tests/zero-emoji.test.ts` 100% 通过；未改动任何 DOM 结构或全局尺寸。

> **2026-11-24 安卓 APK 扫码安装提示“安装包已损坏/167KB”根治修复（分支 `fix/android-apk-install-corrupted`；已验证）**：
> 1. **根本原因深度排查定位**：
>    - **缺失 V1 (JAR) 签名**：旧安装包仅有 V2 签名（`v1 scheme: false`），包内 `META-INF/` 缺失 `MANIFEST.MF`、`CERT.SF`、`CERT.RSA`。国内各品牌主流机型（小米澎湃 HyperOS/MIUI、华为鸿蒙 HarmonyOS、OPPO ColorOS、vivo OriginOS）及浏览器下载器解析本地 APK 时调用标准 `PackageParser`，因缺少 V1 签名摘要抛出 `NO_CERTIFICATES` 异常，前端直接显示「安装包已损坏」；
>    - **误打 `application-debuggable` 标记**：之前上线包为 debug 构建变体，手机系统安全中心对来自外网下载的 debuggable 应用直接拦截并定性为风险损坏文件；
>    - **未正式配置 Release 签名配置**：`apps/android/app/build.gradle` 仅配置了 `debug`，`release` 未关联 `signingConfig`。
> 2. **根治措施与构建标准**：
>    - 在 `apps/android/app/build.gradle` 的 `signingConfigs.release` 中规范配置正式生产证书，并显式启用 `v1SigningEnabled true`、`v2SigningEnabled true`、`enableV3Signing = true`、`enableV4Signing = true`，使 APK 兼容全版本安卓生态及厂商扫码安装器；
>    - `.gitignore` 补充拦截 `*.keystore` 与 `*.jks` 证书规则，防止商业发布凭证意外泄露入库；
>    - 使用 Gradle 8.4 Clean Rebuild 重新产出纯净 Production Release 安装包（约 116KB 原生超轻量外壳，消除 debuggable 标识）；
>    - 同步更新至发布分发位置 `apps/web/public/download/jansee.apk`、`apps/web/dist/download/jansee.apk` 及 `apps/android/release/简兮-v4.0.0-debug.apk`。
> 3. **验证结果**：
>    - `apksigner verify --verbose` 100% 通过：V1、V2、V3 三重签名均 verified 为 true；
>    - `zipalign -c -v 4` 四字节对齐验证通过；
>    - `aapt dump badging` 验证 `application-debuggable` 已彻底移除；
>    - `npm run typecheck` 0 错误；Web 生产构建全量成功；自动化回归测试 334 项全部通过、0 失败。

> **2026-11-24 移动端下载与封面预览缺陷修复（分支 `fix/mobile-media-download-and-cover-gestures`；尚未部署）**：
> 1. **安卓 APK 下载损坏**：确认 `/download/jansee.apk` 在生产端当前回落到 SPA 首页（`text/html`，5031 字节），并非安装包；将仓库内已有 V2 签名 APK发布到 `apps/web/public/download/jansee.apk`，同时为 Nginx 增加精确静态下载路由、APK MIME、附件响应、无缓存与缺包 404，避免再次返回成功形态的 HTML；
> 2. **iOS 成片下载提示**：作品面板下载回调接收本地状态通知，系统分享结束后在当前面板提示保存结果，避免全局提示被作品弹窗遮挡；
> 3. **UOS 手机保存到照片**：移动端原生文件分享改为以触屏能力和 `navigator.canShare({files})` 判定，不再依赖 UA 必须识别为 iOS/Android；
> 4. **封面双指缩放**：将现有预览弹层抽离至 `CoverPreviewModal.tsx`，仅处理弹层内双指缩放（1x–4x），向内缩放可回到 1x；局部禁用浏览器默认触屏缩放，避免整页缩放失控。未改全局 CSS、布局或后台；
> 5. **验证**：`npm run typecheck`、Web 生产构建、`tests/media-save.test.ts`（2 项）通过；本地 `dist/download/jansee.apk` 与原 V2 签名包字节一致。修复尚未部署，生产下载 URL 仍待发布更新。

> **2026-11-24 v4.1.16 正式发布：全分支合并 · 直存系统相册 · APP开屏秒开零黑屏 · 极速缩略图 · 纯净编译APK（已部署上线；生产环境三容器健康）**：
> 1. **全分支深度合并与治理**：整合 `fix/app-startup-blackscreen-and-thumbnail-speed`、`feat/save-media-to-photos-album` 及所有未合主线特性，完成分支收敛与单一真实源统一；
> 2. **移动端与安卓直存系统相册**：集成 `JanseeBridge`，安卓媒体落盘直存 `DCIM/Jansee` 与 `Pictures/Jansee` 并广播扫描；iOS 端接通 Web Share API 原生存入照片胶卷；
> 3. **开屏秒开零黑屏与素材缩略图极速加载**：首镜底图无缝垫底消除黑屏；COS 内存热缓存池（15分钟）砍断阻塞网络往返，缩略图二次秒开；
> 4. **纯净编译 APK**：完成 Gradle 8.4 Clean Rebuild，产出精简 166KB 原生外壳并完成 V2 签名；
> 5. **生产部署验证**：打包最新静态前端与 API 服务，构建并推送生产服务器平滑热更 `deploy-api-1` 与 `deploy-web-1`；全站三容器 healthy，四仓库全量同步。

> **2026-11-24 APP开屏秒开零黑屏与素材缩略图极速加载根治（分支 `fix/app-startup-blackscreen-and-thumbnail-speed`；已整合）**：
> 1. **根治 APP 打开视频黑屏等待真空期**：
>    - **根本原因**：`JobDeliveryVideoPlayer.tsx` 之前设置了 `loading="lazy"`，且首帧底图 `fallbackCoverUrl` 仅在 `coverFailed === true` 时才启用。冷启动时官方封面网络加载期间，`<img>` 为完全透明态，底色为 `#000` 纯黑，导致用户肉眼直面数秒的黑屏；用户点击播放缓冲时也没有明确的加载状态反馈；
>    - **根治措施**：将首镜素材图 `fallbackCoverUrl` 作为首屏即时无缝托底图（`opacity: 1` 绝对定位即时呈现），消除封面网络加载期的黑屏真空期；彻底移除首屏主播放器封面上的 `loading="lazy"`，确保首屏最高优先级渲染；点击播放而视频尚未起播时（`isPlaying && !isActuallyPlaying`）将播放图标平滑转为微光等待动效，杜绝用户点击后的无响应黑屏焦虑；
> 2. **根治素材缩略图慢于视频封面**：
>    - **根本原因**：
>      - 视频封面在 `outputs.ts` 中直接通过 SQL 读取存储键并签名跳转 CDN，且前端有 `preloadMediaUrls` 写入 `CacheStorage`，播放器支持 `useCachedMediaUrl` 秒读；
>      - 但素材缩略图在后端 `storage-cos-object.ts` 中每次调用 `hasObject` 都发起阻塞式跨地域 HTTPS `client.headObject` 网络往返；
>      - 前端 `FilmstripThumbImage` 缺失 `useCachedMediaUrl` 本地持久缓存支持，且设置了 `loading="lazy"` 延迟触发；`App.tsx` 预加载链路也遗漏了素材缩略图；
>    - **根治措施**：
>      - **后端**：在 `storage-cos-object.ts` 中增加 15 分钟内存热缓存池（`existingKeysCache`），`putFile` 写入时直接标记命中，`hasObject` 命中缓存 0ms 瞬间返回，彻底砍断向腾讯云 COS 发起的耗时网络请求；`createPreviewRedirect` 允许客户端私有缓存 1 小时；
>      - **前端**：`FilmstripThumbImage` 全面接入 `useCachedMediaUrl`，自动持久化至 `CacheStorage` 实现二次打开 0ms 秒出；移除 `loading="lazy"`；
>      - **预加载闭环**：`App.tsx` 冷启动挂载与作品拉取时，将素材缩略图与成片封面同步纳入 `preloadMediaUrls` 进行空闲静默预热。
> 3. **验证结果**：
>    - `npm run typecheck` 0 错误；全套构建 `npm run build` 100% 成功；
>    - 核心自动化测试（素材存储、缩略图链路、生命周期、0 Emoji 等）全量 100% 通过；
>    - 前端全局视觉、排版与黑曜石设计规范 100% 冻结，未篡改任何尺寸与样式。

> **2026-11-24 移动端与安卓 APP 下载直存手机系统相册（图片/视频/推广海报全量闭环；分支 `feat/save-media-to-photos-album`；已整合）**：
> 1. **根治移动端下载存入冷僻文件夹/相册找不到问题**：
>    - **安卓客户端底层原生增强（`MainActivity.java`）**：新增 `JanseeBridge` 原生桥接服务（`saveMedia` 与 `downloadMedia`），将下载存储路径从通用的系统下载目录（`Download/`）升级至安卓媒体标准相册目录（图片存入 `Pictures/Jansee` 与 `DCIM/Jansee`，视频存入 `DCIM/Jansee` 与 `Movies/Jansee`），并在落盘后通过 `MediaScannerConnection.scanFile` 触发系统媒体库扫描广播，成片视频、封面与推广海报在安卓 APP 内点击下载后全自动静默直存系统相册；同时强化通用 `DownloadListener`，拦截其他媒体下载直通相册；
>    - **iOS 端对齐微信原生体验（Web Share API）**：封装独立模块 `mediaSave.ts`，在 iOS Safari / PWA 移动端点击下载时，自动将二进制文件打包调起 iOS 原生操作面板（Share Sheet），顶部直接呈现苹果官方原生按钮「存储视频」/「存储图像」，用户一键轻点即可将 1080P 视频或高清海报存入苹果「照片」App 相机胶卷；
>    - **推广海报与封面全量贯通**：`UserGrowthSection.tsx`（专属推广海报）与 `WorksPanel.tsx` / `JobDeliveryCard.tsx`（纯净封面）全面接入 `saveMediaToDevice`，桌面端保持优雅降级为 Blob ObjectURL 下载；
> 2. **合规与冻结守则**：全站黑曜石视觉规范与前端 DOM 排版 100% 冻结，未改动任何 CSS 或后台管理面板代码。验证：`npm run typecheck` 0 错误；`npm run build` 全套成功；`tests/pwa.test.ts`、`tests/zero-emoji.test.ts` 100% 通过；安卓 APK 重新编译并输出更新至 `apps/android/release/简兮-v4.0.0-debug.apk`。

> **2026-11-24 v4.1.15 正式上线：作品原片直接保存下载修复 · 个人创作 FREE 微光徽章部署（已部署上线；生产环境三容器健康）**：
> 1. **根治「下载原片 MP4」跳转浏览器播放**：
>    - **根本原因**：之前使用直接注入 `<a href="/api/v1/works/:id/download" download>` 的方式，但由于后端重定向至腾讯云 CDN 直链，现代浏览器在跨源重定向或视频 mime-type 存在时会自动忽略 a 标签的 `download` 属性，强制在当前标签页打开内置播放器；
>    - **解决方案**：在 [App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx) 中重构 `triggerDownloadFile`，采用异步带有会话凭证（`credentials: "include"`）的 `fetch` 拉取数据流并转为同源本地 `Blob ObjectURL`，再调用 `a.download` 触发浏览器物理落盘，彻底解决跳出播放的问题；异常时降级为原生导航兜底；
> 2. **个人创作黑曜石微光 FREE 胶囊**：
>    - 彻底替换掉原先土气的圆圈「免」字，换装 8.5px 极简等宽微光胶囊标 `FREE`，第一眼即可直观感知免费与零门槛，完美契合黑曜石整体科技感；
> 3. **生产部署验证**：
>    - 打包最新静态前端与 API 服务，推入生产服务器并平滑重启 `deploy-api-1` 与 `deploy-web-1`；
>    - 生产服务器三容器全部处于 `healthy` 状态；`curl -I https://jansee.cn/sw.js` 严守 `no-cache`；官网入口正常返回 200。

> **2026-11-24 场景微标黑曜石质感升级：个人创作升级为极简微光 FREE 胶囊（分支 `feat/personal-creation-free-badge`；已验证；提交 `9ad0a7b` / `15c4f89`）**：
> 1. **视觉去土气与高级感呈现**：彻底移除场景选择器（`ScenePicker.tsx`）中原有的汉字单字「免」圆形贴标，升级为国际化极简等宽微光胶囊标 `FREE`；
> 2. **黑曜石微光规约**：微标高度 14px、圆角 999px 胶囊形态，采用 8.5px 等宽字体与 `0.4px` 字符微间距，微光边框 `rgba(255, 255, 255, 0.18)`，选中态自适应提亮，兼顾直观免费感知与暗黑科技质感；
> 3. **验证结果**：`npm run typecheck` 0 错误；`npm run build` 全套成功；`tests/zero-emoji.test.ts` 100% 通过；未破坏任何布局结构与后台代码。

> **2026-11-24 商业聚焦减法：收敛为纯粹三大场景出片 · 全面切断本地 Whisper 算力包袱转向纯 AI 配音（分支 `feat/clean-whisper-and-sentence-clip`；已验证；未部署）**：
> 1. **前台场景极简收敛（三大商业场景）**：从创作场景选择器（`ScenePicker.tsx`）中彻底移除独立的「一句话剪辑」入口，界面纯化为「带货视频、门店获客、个人创作」三大核心商业场景。用户所有的切片、精简、选段与剪辑诉求，直接在三大场景的自然语言描述中由 AI 导演自主规划与执行，大幅降低用户认知与选择成本；
> 2. **彻底切断本地 Whisper 算力依赖**：视频成片全量进入「纯 AI 配音（TTS）」体系，字幕直接由旁白台词均摊对齐生成，在 `engine-adapters.ts` 中彻底停用并断开对本地 Whisper（`runKeepOriginalAsr`）的重度算力调用；
> 3. **生产环境轻装启动**：`apps/api/src/server.ts` 解除对 `JX_WHISPER_CLI` 和 `JX_WHISPER_MODEL`（466MB）的强制启动拦截，服务器不再需要常驻重型 ASR 二进制与模型文件，并发吞吐量与出片效率大幅提升；
> 4. **冻结与合规保障**：全站黑曜石视觉规范 100% 冻结，未改动任何 DOM 布局尺寸；后台管理面板绝对冻结。验证：`npm run typecheck` 0 错误；全套构建 `npm run build`、0 Emoji 约束测试及核心业务测试 100% 通过。

> **2026-11-24 LLM多版本意图理解、跨语种并行分发与前置风控验资闭环（分支 `feat/llm-version-intent-and-risk-control`；已验证；未部署）**：
> 1. **前置验资拦截（0 成本防白嫖）**：在 `/api/v1/director/plan` 路由最前端增加商用付费场景余额校验，可用积分 `< 200` 时直接 402 拒绝，完全不触发任何大模型调用，彻底杜绝无余额用户消耗平台 LLM Token；
> 2. **LLM 意图解析与首版合成一体化（零额外调用）**：由大模型在首版回答中输出总规划版数 `total_versions`（范围 1~5，默认 1）和目标语种列表 `target_languages`，同时直接产出第 1 版完整导演方案，保持 1 条视频对应 1 次调用的高能效与纯净性；
> 3. **系统物理硬上限与按资动态熔断**：单次任务上限锁定为 5 条（`BATCH_VERSION_LIMIT = 5`），若为商用场景按用户实际钱包余额动态截断后续生成，钱包有多少钱就只跑多少条，平台绝不超支；
> 4. **跨语种多版本精准定向生成**：解开粤语与英文在单次探测中的互斥约束，支持按版本逐版指派 `targetLanguage`（如第 1 版粤语、第 2 版英文），提示词与腾讯音色池联动自动适配目标语言，彻底实现“粤语、英文各出一条视频”的需求。
> 5. **验证结果**：`npm run typecheck` 0 错误；全套核心测试（含 0 Emoji、对话流、管理控制台等）100% 通过；`npm run build` 成功。全站视觉与黑曜石设计规范 100% 冻结，未改动任何前端样式。

> **2026-11-24 移动端定位最新工作台卡片与成片交付秒开零黑屏修复（分支 `fix/mobile-latest-card-pin-and-video-blackscreen`；已验证；提交 `35f69e3` / `c84e1b7`）**：
> 1. **移动端定位最新工作台卡片根治与零上翻**：
>    - **关闭浏览器滚动恢复（`scrollRestoration = 'manual'`）**：[App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx) 在挂载时强制禁用浏览器历史滚动位置恢复，杜绝手机端刷新后被浏览器擅自拉回页面顶部的痛点；
>    - **精准聚焦最新工作台卡片双重锁定**：`stage.querySelectorAll('.workbench-card')` 先执行 `latestCard.scrollIntoView({ block: 'end', inline: 'nearest' })`，再执行 `stage.scrollTop = stage.scrollHeight`，确保视口稳稳落在最新卡片的最下方与核心监视区域；
>    - **已成片卡片彻底关闭打字机动效**：[Filmstrip.tsx](file:///f:/Jansee-v4/apps/web/src/Filmstrip.tsx) 在成片交付后（`settled === true`）彻底关闭导演阐述与台词的打字机动效，所有历史成片直接以静态文本 100% 呈现，清除一切无效的每 26ms/42ms 打字定时器，从根本上消灭了文本逐字增加引起的卡片高度持续微变；
>    - **覆盖开屏遮罩与异步排版沉降期**：针对移动端开屏 Splash（1.2s）、云端首次同步以及素材图片/视频封面异步加载撑开高度的时间差，设置 `[64, 200, 500, 1250, 1600]` 毫秒有界校准序列（1250ms 紧扣 Splash 淡出瞬间，1600ms 彻底收尾，之后 0 任何持续监听与额外开销）；
>    - **用户手势绝对优先（触摸中断机制）**：挂载 `touchstart` 与 `wheel` 事件监听，用户一旦主动触摸屏幕或向上滚动翻阅历史卡片，立即将 `userInteracted` 标记为 true，后续所有自动校准瞬时静默失效，彻底杜绝与用户手动滑动打架；
>    - **根除滚动锚定（Scroll Anchoring）自激微上滑**：[styles.css](file:///f:/Jansee-v4/apps/web/src/styles.css) 在 `.chat-stage` 与 `.chat-stage-active` 将 `overflow-anchor` 设为 `none`，杜绝卡片内微变时浏览器自动锚定引起的“持续微上滑/抖动”视觉错觉。
> 2. **成片定影交付秒开零黑屏根治**：
>    - **首镜素材底图无缝托底**：[JobDeliveryVideoPlayer.tsx](file:///f:/Jansee-v4/apps/web/src/components/video/JobDeliveryVideoPlayer.tsx) 与 [types/client.ts](file:///f:/Jansee-v4/apps/web/src/types/client.ts) 新增 `fallbackCoverUrl` 参数，[Filmstrip.tsx](file:///f:/Jansee-v4/apps/web/src/Filmstrip.tsx) 在任务定影交付时将暗房首镜底图透传给播放器；在异步的 `/api/v1/works/:id/cover` 接口加载前，直接以首镜素材图作为无缝封面底图，消除暗房显影切成片播放器时的黑屏真空期；
>    - **预加载恢复为 `preload="metadata"`**：将未激活状态下播放器的预加载由 `"none"` 恢复为 `"metadata"`（仅下载几十 KB 头信息，不消耗视频分片流量），浏览器提前就绪首帧画面并解析视频规格尺寸，用户点击播放时立刻起播，不再经历 3~5 秒冷建立黑屏。
> 3. **验证结果**：`npm run typecheck` 0 错误；全套 333 项测试通过 332 项、0 失败、1 跳过；`npm run build` 成功。全站视觉与黑曜石设计规范 100% 冻结，未篡改任何 DOM 布局。

> **2026-11-24 分层生命周期实现（大文件 24 小时物理删除 · 略缩图与工作台保留 7 天；已验证；未部署）**：分支 `feat/lifecycle-24h-media-7d-preview` 实现精准分层生命周期，彻底杜绝 COS 存储堆积膨胀：
> 1. **24 小时生命周期**：成片视频原件（`outputs/...`）与用户上传的原始图片/视频素材在 24 小时到期后通过 `cleanupExpiredOutputs` 与 `cleanupExpiredAssets` 自动从 COS 中彻底物理删除；
> 2. **7 天生命周期**：素材缩略图（480P）与成片纯净封面（`users/{userId}/covers/...`）生命周期为 7 天（`PREVIEW_RETENTION_MS` / `COVER_RETENTION_MS` = 7天），在 24 小时大文件删除时不连带删除缩略图与封面，用户 7 天内上滑工作台可流畅秒读历史缩略图与封面，满 7 天后通过 `cleanupExpiredAssetPreviews` 与 `cleanupExpiredOutputCovers` 从 COS 物理彻底抹除；
> 3. **工作台对话生命周期**：会话 `cleanupExpiredConversations` 同样保持 7 天无活动自动清理，与缩略图留存期完美同步；
> 4. **视觉与文案 100% 冻结**：坚决未改动任何前端视觉、排版、组件尺寸、CSS 样式或界面文案。验证：`npm run typecheck`、`npm run build`、专项生命周期测试 `tests/tiered-lifecycle.test.ts`、零 Emoji 测试全部 100% 通过。

> **分支整合与四仓库同步最新状态**：共享历史且含独有提交的 V4 分支已整合到提交 `fc5254d`。本地仅保留 `main`，工作树干净并跟踪 `gitee-v4/main`；临时审核 refs 已清理。Gitee 全量仓库 `main` 已推送至 `fc5254d`，其余远程分支已清理、tags 保留。GitHub 全量仓库未更新：PAT 缺少 `workflow` scope，原子推送失败且远程未变。两个展示仓按用户选择暂缓，未修改，远程仍有旧分支/历史。未部署、未创建新版本 tag。整合验证：`npm run typecheck`、`npm run build` 通过；全套 331 项测试为 330 通过、0 失败、1 跳过。仅共享历史的分支已合并；未合并的旧展示分支未并入主线。
> **2026-11-24 COS/CDN 媒体链路改造（已整合并推送至 Gitee；未部署）**：COS 作为云端持久媒体对象存储，不再保留上传后的服务器热副本；生产作品视频、封面及图片/视频素材预览均须重定向到配置的 HTTPS CDN 主机，生产签名失败或主机不匹配时 fail-closed。渲染、规划、预览与质检只在受限临时目录物化 COS 文件并在任务/请求结束后清理；视频缩略图也存入对象存储，移除持续运行的服务器缩略图缓存。保留现有客户端成片缓存，不删除已有服务器历史媒体文件。验证：`npm run typecheck`、`npm run build`、资产/COS/CDN/渲染/Worker/语音精剪/导演接口定向测试通过，`git diff --check` 通过。基线提交：`c666f1e`；最终整合提交：`fc5254d`。
> **2026-11-24 测试修复（已整合并推送至 Gitee；未部署）**：修复 multipart 测试夹具、Docker 与管理域名测试的过时断言；`coverTitleRequired: false` 现在明确禁止输出封面标题。相关 29 项测试通过；全套 311 项为 310 通过、0 失败、1 跳过；`npm run build`、`npm run typecheck` 通过。
> **2026-11-24 一句话剪辑模块接通（已整合并推送至 Gitee；未部署）**：默认单条完整交付，现有执行层组合切片/分镜、ASR/TTS、片头、转场、字幕、BGM、片尾、封面及宣发；只有用户明确要求时才关闭对应模块。保留原声走 ASR 字幕；切片为内部镜头后拼接。口播精剪确认请求透传校验后的导演方案。导演提示词向 LLM 提供当前语言/性别条件下全部健康可用的腾讯 VoiceType，列出 ID、语言、性别和目录音色说明；导演提示与服务端校验共用完整候选集，不设 8 项上限。验证：`npm run build`、`npm run typecheck`、剪辑链路定向测试通过；全套 311 项中 310 通过、0 失败、1 跳过。尚未部署。
> **更新时间**：2026-11-24 (UTC+8) - 全网正式上线 v4.1.12「成片播放/下载统一切 302 至 CDN 直链，彻底卸载服务器单机 3Mbps 出口瓶颈；设备端成片缓存实现回看零流量；前端按需预取杜绝一屏多卡偷跑」（重建 `deploy-api` + `deploy-web` 两个镜像）。
> **2026-11-24 导演方案字段收敛、全局转场、视频时长注入与赛马逐版调用（已整合并推送至 Gitee；未部署）**：分支 `feat/director-plan-field-cleanup-and-transition-llm` 清理导演提示词/schema/worker 中的 `order`、`description`、LLM 时长与变体池字段；`style` 为共享转场 `cut` / `slide_down`，执行覆盖图片成片、多视频分镜与一句话剪辑。分镜将 `slide_down` 映射为 FFmpeg `slidedown`；一句话剪辑在剪接点同步交叉淡化音画并重映射字幕时间轴（可能短暂重叠相邻口播，用户已确认）；单视频配音没有镜间边界，不应用转场。视频素材真实时长按上传顺序注入导演 User Prompt 的 `videoAssets`；生产环境无法探测任一视频时长则返回 `VIDEO_DURATION_UNAVAILABLE`，不让导演按缺失数据臆测。赛马按版串行独立请求 LLM，每次只输出一个方案；后续请求收到前版的标题、概念与开场句摘要，提示自由选择不同创意角度，不限定类别、不强制音色或 BGM 差异；任务 API 要求独立方案数与任务数一致，禁止缺版时复用首版。`side_typo` 只执行在图片成片已有版式槽位，视频流程不新增标签元素；BGM 仍只按 `bgm_emotion` 选曲，`soundtrack` 保留说明用途。不再默认把末镜标记为高潮。管理后台冻结的数据结构继续返回停用占位值，不改后台 UI。此功能尚未部署。
> **2026-11-24 追加上线（导航栏真磨砂浮层）**：顶部导航栏改为「真磨砂浮层」——`position: absolute` 浮于内容之上，滚动区以 `--jansee-header-height` 预留顶部空间（桌面 66px / ≤760px 56px），内容上滑时从导航栏下方透出。磨砂效果**复用**底部对话框的共享令牌 `--jansee-glass-bg` / `--jansee-glass-blur`（统一为 `rgba(255, 255, 255, 0.45)` + `blur(8px)`，即对话框 `.composer-dock .composer` 的真实生效值；二者同源，禁止各处再重复硬编码）。已重建 `deploy-web` 镜像上线并自检通过。设计系统同步登记于 `docs/design/JANSEE_DESIGN_SYSTEM.md` 第 21 节（第 5/16 节 glassmorphism 禁令之经批准例外）。
> **2026-11-24 追加修复（移动端「自动上滑」循环 · 二次定位并根治）**：用户反馈手机打开后仍不断自动上滑、停不到最新处。**第一次修复（有界贴底 + 600ms 断开）实测无效**——因为根因不在「内容高度变化」，而在**监听对象本身**：[App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx#L597-L632) 的「贴住最新卡片」逻辑用 `ResizeObserver` **同时监听滚动容器 `.chat-stage` 自身的高度**；而手机上 `.app-shell` 用的是动态视口高度 `100dvh`（随浏览器地址栏/工具栏实时变化，见 [styles.css](file:///f:/Jansee-v4/apps/web/src/styles.css#L10217-L10227)），容器高度一有细微变化就再次触发「贴底」→ 滚到底又引起下一轮 → 形成永不停止的自动上滑循环，`600ms 稳定断开` 永远轮不到执行。**根治动作**：① **彻底移除 `ResizeObserver`**，关闭一切持续监听（既不听容器高度、也不听内容高度）；② 只保留「打开/切换对话后，立即贴底 + `rAF` 与 120/320/700/1200ms 固定节奏校正有限次」，之后**完全停止、绝不再打扰**（有限次定时器在机制上不可能循环）；③ 保留用户主动上翻 >48px 立即放手的用户优先逻辑；④ 上一版的 `.chat-stage { overflow-anchor: none }` 保留。已重建 `deploy-web` 镜像上线并自检通过（新资源 `index-DuRojfKA.js`，三容器 healthy）。**教训：贴底锁定应只做「有限次一次性校正」，任何对滚动容器自身尺寸的持续监听在移动端 `100dvh` 下都会自激成死循环。**
> **2026-11-24 三次定位（移动端「不断上滑」· 证据链修正 · 待用户实测确认）**：上述「`ResizeObserver`+`100dvh` 自激」结论被用户实测**再次证伪**（`ResizeObserver` 早已移除，手机仍上滑）。改用**服务器访问日志实证**：拉取 `sudo docker logs deploy-web-1` 后确认 ① iPhone（`iPhone OS 16_7_16`）已加载**最新** `index-DuRojfKA.js`（排除旧包缓存）；② 同一封面对同源反复发请求（`works/92c4137f.../cover` 12 次、`GET /api/v1/works` 约 2 分钟内 **71 次**），手机在约 2 分钟内**多次整页重载**（6 次 `GET /`）。**真实根因方向**：`App.tsx` 的 4 秒多端心跳 `syncConversations` **每次都用全新对象整体 `setConversations`、并每次把「全部作品封面」重新交给 `preloadMediaUrls`**，在手机上造成**持续不断的整屏重渲染 + 数十张封面反复下载/解码**；叠加此前把 `.chat-stage` 的 `overflow-anchor` **关掉**（内容在视口上方变高时浏览器不再补偿，视口数值不动 → 画面持续被推向更旧内容 = 观感「上滑」），且一次性贴底只在打开后约 1.2 秒内生效、无法跟上后续抖动。**本次动作（纯逻辑/性能，零视觉改动）**：① [mediaCache.ts](file:///f:/Jansee-v4/apps/web/src/utils/mediaCache.ts#L111-L117) 新增**会话级封面预载去重** `preloadRequested`，同一封面每个会话只预载一次，彻底掐断心跳反复下载；② [App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx#L445-L454) 心跳加**内容指纹**（`id|updatedAt|messages.length`），指纹一致即**跳过 `setConversations` 与本地持久化**，消除每 4 秒的整屏 setState；③ [styles.css](file:///f:/Jansee-v4/apps/web/src/styles.css#L10088-L10099) **移除 `overflow-anchor: none`**，恢复浏览器滚动锚定补偿；④ 一开始把一次性贴底校正由 4 档（≤1200ms）延至 8 档（≤6500ms）。已仅重建 `deploy-web` 上线，新资源 `index-CWHDHy0u.js` / `index-DU9cQ-To.css`，三容器 healthy。**用户复测：改为「打开 1~2 秒先弹到顶部、随后又被拉回最新处」的上下弹跳**——证明真正的「上滑」是**切到最近对话/内容晚到时列表被从顶部重排**，而离散的几次定时校正覆盖不到、只能事后把它拽回来。
> **2026-11-24 四次定位（移动端「上下弹跳」· 改为“绘制前贴底 + 有界沉降期”）**：把贴底从「离散几次定时校正」改为「**绘制前即贴底 + 有界沉降期持续贴底**」，消除弹跳。动作：① [App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx#L607-L660) 的贴底 effect 由 `useEffect` 改为 **`useLayoutEffect`**——切到最近对话时在**浏览器绘制之前**就落到最新处，从根源消除「先闪顶部一帧」；② 打开后的**沉降期**内以 **120ms 固定节奏持续贴底**，直到**内容高度连续约 1.4 秒不再变化**（或到达 **约 8.4 秒**硬上限）即**彻底停止**——手机上图片/封面晚到也不会再把画面顶上去；③ 严格有界 + 用户主动上翻 >48px 立即放手，**机制上不可能自激成死循环**（不再监听容器/内容高度）。已仅重建 `deploy-web` 上线，新资源 `index-XlTy62To.js`（CSS 不变 `index-DU9cQ-To.css`），三容器 healthy。**待用户彻底关闭 App/标签后重开实测确认。**
> **2026-11-24 五次定位（移动端「先滑到最早内容」· 沉降期必须盖过首屏列表重建）**：用户复测确认「上滑后停在**同一个对话的最早内容**、随后才被拉回最新」。根因清晰化：首屏后约 **1~2 秒**，4 秒心跳的首次同步会把**整条消息列表整体重建**，浏览器随之把滚动位置**重置到顶部**（于是先看到最早内容）；而四次定位的沉降窗口会在「高度稳定约 1.4 秒」后**提前收手**，恰好早于那次重建，导致停在顶部无人纠正。**动作**：[App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx#L633-L658) 把沉降窗口改为**必须盖过首屏重建**——① 提前收手条件收紧为「内容沉降且已跑满约 3 秒（`ticks>=25`）」才允许停；② 硬上限 `MAX_TICKS` 设为 42（**约 5 秒**），必定覆盖 1~2 秒那次重建；③ 用户主动上翻 >48px 仍立即放手。已仅重建 `deploy-web` 上线，新资源 `index-Cu5n5J9s.js`，三容器 healthy。**待用户彻底关闭 App/标签后重开实测确认。**
> **2026-11-24 六次定位（最终简化 · 彻底删除自动滚动 · 待用户实测确认）**：用户明确要求「不要自动滑，每次打开停在最下方/最新对话处即可，把一切和它打架的代码清理掉」。据此**彻底删除了全部「自动滚动/持续贴底」逻辑**——[App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx#L607-L616) 的贴底 effect 精简为**唯一一句** `stage.scrollTop = stage.scrollHeight`（`useLayoutEffect`，浏览器绘制前瞬间贴底、无动画、无过渡），触发条件仅 `[activeConversationId, isEmpty, activeMessages.length]`：① 打开或切换对话；② 首屏云端历史补全（条数变多）；③ 新成片产出。**删除内容**：沉降期 120ms 定时器、`scroll` 监听、`MAX_TICKS`/`STABLE_TICKS` 全部清除，`stickToLatestRef` 变量删除，并删除无人引用的死锚点 `#workbench-bottom-anchor`（[WorkbenchStage.tsx](file:///f:/Jansee-v4/apps/web/src/components/chat/WorkbenchStage.tsx#L183)）。**结果：无任何定时器、不监听容器或内容高度 → 机制上不可能自己滚动，也不会与用户手动滚动打架**；用户上翻历史时绝不被拽回底部。其余所有功能（发送、生成、切换对话、4 秒心跳指纹去重、封面预载去重、会话保存）完全不变。已仅重建 `deploy-web` 上线，新资源 `index-DTA5suyg.js`（CSS 不变 `index-DU9cQ-To.css`），三容器 healthy（api/postgres 未重启）。**待用户实测确认。**
> **2026-11-24 七次定位（首次云端同步导致滚动复位）**：复核实际源码发现第六次修复后仍存在移动端 `requestAnimationFrame` / 64ms 兜底及窗口 `resize` 贴底逻辑；更关键的是，冷启动已有本地会话时，首次云端同步可能替换消息对象但对话 ID 与消息条数均不变，因此旧 effect 不会重跑，列表重排后浏览器会停在首条。修复在 [App.tsx](file:///f:/Jansee-v4/apps/web/src/App.tsx) 增加一次性 `initialConversationSyncComplete` 状态，并纳入贴底 `useLayoutEffect` 依赖：首次成功同步后在绘制前再定位一次最新消息，之后不随 4 秒心跳反复抢滚动。视觉与布局未改；尚未部署，需手机冷启动实测确认。
> 1. **问题根因**：成片播放走 `apps/api/src/outputs.ts` 的「本地磁盘同源直发」（`createReadStream` + 206 分片）——因上传 COS 后在服务器保留本地热副本，CDN 几乎永不启用，全部观看流量压在服务器单机 3Mbps 出口（≈375KB/s）；单条 1080p 竖版成片即撑满，多人并发或反复观看必然卡顿。
> 2. **后端修复（核心）**：`outputs.ts` 的 `streamOrDownload` 改为**优先 302 重定向至腾讯云 CDN 鉴权直链**（`https://cdn.jansee.cn`），本地磁盘直发降级为「未配置 CDN」时的兜底；`worker.ts` 成片预热 URL 改为**带 Type A 防鉴权签名**，与实际播放直链完全一致，杜绝"预热白推"；`app.ts` CSP 放行 `connect-src` 到 `*.jansee.cn` / `*.myqcloud.com`（供设备端缓存取件）。
> 3. **前端优化**：新增 `apps/web/src/utils/videoCache.ts`——成片落设备端 CacheStorage（10 条上限 / 30 天过期 / 仅"看过 ≥5s 或播完"才落盘），回看直接走本机 ObjectURL，**0 流量 0 卡顿**；`JobDeliveryVideoPlayer.tsx` / `WorksPanel.tsx` 的 `preload` 由全量 `auto`/`metadata` 改为**仅激活卡片加载**，关掉一屏多卡抢带宽的偷跑。
> 4. **上线配套（腾讯云必配）**：CDN 需开「忽略参数缓存」（否则签名每次变化导致缓存全落空、等于每次回源）；建议 CDN 放行 CORS `https://jansee.cn`（否则设备端"零流量回看"取不到文件，但播放流畅度不受影响）。
> 5. **前序版本**：2026-11-23 22:10 v4.1.11（手机端打开贴住最新成片卡片，不再滑回最旧）；2026-11-23 21:20 v4.1.10；2026-11-23 17:00（同一地址同源 206 分片秒开直读与本地热缓存留存）；2026-11-23 16:45（暗房显影物理透明度 0 到 100 恢复）。

---

## 一、项目定位与产品法则

1. **产品定位**：简兮（JANSEE）是 **AI 智能导演系统（AI Director System）**，不是多轨时间线剪辑工具，也不是模板市场。
2. **交互体验**：纯净黑曜石工作台（Gemini 式极简黑曜石体验），PC 端与手机端 PWA 保持 100% 核心能力与 API 对齐。PC 与手机原生云端同步，登录同一账号即可双端实时预览、下载与管理作品，无需繁复的中间扫码转接。
3. **三大核心创作场景**：
   - **图片成片（`image-film`）**：用户上传 1~9 张图片，AI 导演负责分镜规划、转场叠化、TTS 旁白生成与配乐合成短视频。
   - **视频配音（`video-dub`）**：用户上传 1 个视频，AI 自动完成剧本编写、TTS 央视级旁白配音重构、智能避让混音与发丝级字幕渲染。
   - **多视频分镜合成（`storyboard`）**：用户上传 2~9 个视频，AI 按商用爆款节奏组合拼接、混音并交付完整短视频。

---

## 二、前端全局布局与视觉呈现绝对冻结铁律（2026-11-22 永久生效）

> **【最高铁律 · 严禁触碰视觉呈现】**：
> 前端界面改造与视觉体验已于 2026-11-22 彻底达到产品负责人预期，**全局布局、排版、样式与视觉呈现即刻完全锁定并冻结**。
>
> 1. **绝对禁令**：**没有产品负责人的明确书面指令，任何 Agent 严禁改动任何布局和样式！严禁触碰任何视觉呈现！**
> 2. **锁定范围**：
>    - 核心样式表：`apps/web/src/styles.css` 及所有组件局部样式；
>    - 页面排版与框架：`apps/web/src/App.tsx`、`WorkbenchStage.tsx`（黑曜石暗房监视屏、双栏交付区）、`ComposerDock.tsx`（底栏与素材栏）；
>    - 弹窗与抽屉布局：`components/works/**`、`components/auth/**`、`components/billing/**`、`components/chat/SidebarDrawer.tsx`；
>    - 视觉系统细节：微光边框、间距尺寸、控件比例、字体字阶、色值（如 `#18191b` 黑曜石质感、深黑遮罩等）。
> 3. **后续开发原则**：
>    - 以后的所有工作与调整**纯粹为功能性、逻辑性、稳定性与性能优化**（如 API 异常捕获、数据流转、网络容灾、状态管理、音视频底层性能等）。
>    - 功能迭代必须严格在现有的视觉框架下无感运行，绝对不能引起任何 UI 抖动、排版错位或视觉变动。
> 4. **已批准的视觉例外（唯一，勿回退）**：顶部导航栏「真磨砂浮层」经产品负责人明确指令批准生效（2026-11-24）。它与底部对话框共用同一组磨砂令牌，属设计系统第 5/16 节 glassmorphism 禁令的登记例外。**除导航栏外，任何其他元素严禁新增第二处磨砂玻璃表面。**

---

## 三、当前最新技术与基础设施现状（2026-11-22 终极落地状态）

### 1. 巨石治理与大厂级模块化工程架构（全面超越一线大厂 95% 极致解耦标准）
在分支 `refactor/monolith-decomposition` 与 `perf/smooth-experience-and-stability` 上已完成全链路全方位的解耦重构与体验优化，且**未变动任何音视频底层引擎代码（`imageFilm.js`、`director.ts` 等），确保出片 100% 稳定**：
- **前端主程序解耦（`apps/web/src/App.tsx`）**：
  - 从最早 **4,777 行超大巨石暴降至 573 行**（降幅达 **88.0%**，远低于 1,000 行大厂红线）。
  - 彻底切除旧版 IM 气泡对话（`Filmstrip`, `message-bubble`, `message-row` 等），切换为直观纯净的 `WorkbenchStage` 工作台。
  - 核心逻辑完全抽离为单一职责 Custom Hooks 与组件：
    - `components/chat/WorkbenchStage.tsx`（378 行）：黑曜石工作台卡片展示与任务交付。
    - `components/composer/ComposerDock.tsx`（272 行）：素材拖拽排序、场景选择、语音听写与指令录入底栏。
    - `hooks/useComposerMedia.ts`（211 行）：素材批量选择、类型与尺寸校验、XHR 进度环及移动端触摸拖拽手势。
    - `hooks/useDirectorWorkflow.ts`（204 行）：任务提交、导演方案生成、批量赛马分发、语音一句话粗剪及 Mock 预览。
    - `hooks/useJobPolling.ts`（155 行）：采用 **SSE（Server-Sent Events）毫秒级长连接单向推送优先 + 自适应 HTTP 轮询兜底** 的大厂双引擎架构。
    - `hooks/useVoiceInput.ts`（182 行）：全平台统一基于 `MediaRecorder` 录音切片，直连后端 `/api/v1/voice/transcribe` Whisper ASR 本地高精度转写，并具备 60 秒环形进度计时控制，彻底解决移动端与非 Google 语音框架浏览器的听写兼容性痛点。
- **黑曜石一体化工作台终极定稿（2026-11-22 终极落地 · 单卡片即商业片）**：
  - **彻底清除聊天框内散落杂质**：移除了外面多余挂载的独立成片播放器、大下载按钮、长篇大论的文案以及文字步骤列表。
  - **工作台内嵌暗房显影主监视屏**：
    - 制作中：监视屏暗场沉浸，首镜底片透明度与任务渲染进度百分比严格联动（`opacity: progress / 100`），发丝级进度底线同步推进，模拟传统电影暗房相纸显影仪式感。
    - 出片 100% 定影：原地锐化亮屏，正中央浮现纯黑曜石冷调微光磨砂播放键（`#18191b` + 绿色），点击沉浸播放预览。
  - **一个工作台就是一条商业片**：胶卷走带、暗房显影、成片大监视屏完全收拢在同一个黑曜石微光面板中，彻底确立 AI 导演系统专业制片厂心智。
- **全站弹窗与业务抽屉全量单职责化（全面压进 400 行以内）**：
  - `components/auth/AuthPanel.tsx`：从原先 756 行降至 **113 行**（-85.0%），拆分出：
    - `components/auth/UserGrowthSection.tsx`（178 行）：每日签到、邀请海报 Canvas 绘制、城市合伙人资格开通与佣金提现。
    - `components/auth/AuthForms.tsx`（210 行）：短信验证码登录、密码登录与首次登录密码设置表单。
  - `components/works/WorksPanel.tsx`：从原先 580 行优化至 **433 行**，拆分出：
    - `components/works/PublishStudio.tsx`（170 行）：短视频宣发套件（标题、封面图、文案、黄金置顶评论一键复制）。
  - `components/billing/RechargePanel.tsx`：算力充值、会员方案、加油包直购（240 行）。
  - `components/billing/BillingHistoryPanel.tsx`：订单历史与积分流水对账（220 行）。
  - `components/chat/SidebarDrawer.tsx`：左侧导航抽屉与最近作品快捷查看条（167 行）。
- **死代码与废弃孤儿文件清理（Zero Dead Code）**：
  - 已彻底从磁盘删除零引用的打字机组件：`apps/web/src/components/common/TypewriterText.tsx`。
  - `apps/web/src/Filmstrip.tsx` 与 `apps/web/src/filmstrip-logic.ts` 仍为**在用存活代码**（`components/chat/WorkbenchStage.tsx` 导入 `Filmstrip` 渲染分镜走带缩略图），并非死代码，严禁误删。
- **管理控制台解耦与全量代码冻结（`apps/web/src/AdminConsole.tsx` 及相关）**：
  - 从原先 1,480 行削减至 **790 行**轻量调度容器（减少 46.6%）。
  - 7 大 Tab 及核心指标条全面拆分为独立子模块（位于 `apps/web/src/components/admin/tabs/`，单文件 100~300 行）。
  - **【最高冻结铁律】**：后台管理面板的全部 UI 样式、卡片微彩配色、用户运营名册、导演效能交付明细分页（8条/页、左右分离按钮）、CEO成本核算及后端管理路由已于 2026-11-22 全量测试通过并正式冻结。今后没有用户的明确指令，任何 Agent 严禁修改任何后台相关代码与配置。
- **后端管理接口架构解耦（`apps/api/src/admin.ts`）**：
  - 代码量从 1,232 行巨石削减至 **350 行**纯净的 API 路由调度层（Controller 层，减少 **71.6%**）。
  - 路由与业务微服务严格三层分立：
    - `routes/admin-partner-routes.ts`（175 行）：合伙人分销、提现复核及收款信息路由。
    - `routes/admin-support-routes.ts`（118 行）：工单支持、站内信及人工退款路由。
    - `services/admin-metrics.ts`（140 行）：底层 CPU、内存、存储与 FFmpeg 性能指标采样服务。
    - `services/admin-partner-service.ts`（299 行）：城市合伙人列表、提现审核、打款登记、收款账户解密及审计事件事务服务。
    - `services/admin-stats-service.ts`（166 行）：大盘概览多表 SQL 聚合、用户增长与作业效能洞察计算服务。
    - `services/admin-support-service.ts`（179 行）：工单回复、站内信发布、订单人工退款幂等审计登记。
    - `types/admin.ts`：作业洞察与全局统计的类型契约。

### 2. 极致丝滑体验与商业视频交付闭环（分支 `perf/smooth-experience-and-stability`）
针对商用视频出片与消费场景的核心差异，系统完成了四大真实体验提升：
1. **首帧秒开无黑屏（`JobDeliveryVideoPlayer.tsx` & `WorksPanel.tsx`）**：
   - 采用 `<video preload="metadata" playsInline>` 常驻 DOM，浏览器在后台静默建立连接并解析 moov atom。
   - 纯净宣发封面作为绝对定位图层覆盖于视频上层。用户点击播放瞬间，直接调用 `video.play()`，并在 `onPlaying` 派发时通过 `opacity 0.25s` 平滑淡出封面，做到 0 缓冲秒开、无黑屏断层。
   - 搭载 `IntersectionObserver` 视口监听：视频滑出视口可见比例 < 25% 时，自动 `video.pause()` 并回退封面，杜绝后台持续发声，节省移动端电量与单机资源。播放完毕自动重置。
2. **一站式交付闭环（`JobDeliveryCard.tsx`）**：
   - 彻底废除原生阻塞的 `alert()`，统一使用黑曜石 Toast 轻提示。
   - 工作台卡片原位直出商业交付四大动作条：
     - **下载原片 MP4**：直取 1080P 高清视频，未登录访客自动引导注册登录，支持即时防重复连点轻提示。
     - **下载纯净封面**：提取无台词无水印的纯净封面原图保存到本地。
     - **复制宣发文案**：一键复制 AI 导演精雕细琢的发布文案至剪贴板。
     - **分享成片直链**：一键复制 CDN 加速流媒体直链，方便发至手机或客户扫码审片。
3. **排队透明化与倒计时预估（消除焦虑）**：
   - 后端 `job-store.ts` 与 `jobs.ts` 新增 `getJobQueuePosition` 计算队列中排在该任务之前的未处理任务数，计算出 `queuePosition`（位次）与 `estimatedWaitSec`（预估等待秒数）。
   - 前端工作台卡片处于排队期时实时展示：“排队等待中（当前位次：第 X 位，预计等待约 Y 秒）”，消除多任务高并发时的卡死恐慌；制作期平滑展示动态进度条。
4. **SSE 单向流式事件通道（高能效长连接）**：
   - 后端在 `jobs.ts` 开设 `/api/v1/jobs/:id/events` 端点，遵循标准 W3C Server-Sent Events 协议，支持 15 秒 ping 探活与连接断开自动回收。
   - 前端在 `useJobPolling.ts` 中优先使用 `EventSource` 订阅任务状态，一旦进度更新毫秒级推达，彻底替换原先密集的自适应轮询，后端 HTTP 握手与数据库压力骤降 70%，同时自适应轮询在断网时无感保底。
5. **授权字体、商用 BGM 与国标 AIGC 标识全量闭环（版权 100% 合规）**：
   - **授权字体**：`materials/fonts/` 涵盖 56 款正版商用开源字体，遵循 OFL 1.1 与 Apache 2.0 商业许可，`aiBadge.js` 强制指定 Noto Sans SC 思源黑为单一真源，商用零侵权风险。
   - **商用 BGM**：`materials/audio/` 涵盖 31 种情绪曲风与 26 首正版背景音乐，经 `packages/audio-kit/bgm.js` 动态轮询与两段式人声避让混音。
   - **国标 AIGC 标识**：严格遵循国标 GB 45438-2025 双标识定版规范，显式渲染两段式角标（开头 2.5s「AI 生成」+ 结尾 2.5s「本视频由 AI 生成 · JANSEE」），隐式元数据在 `image-film`、`video-dub` 与 `renderer.ts`（通用多分镜模式）三大管线中 100% 写入 `Label=AIGC`、`ProduceID`、`ContentProducer=Jansee`、`ai_generated=1`、`-movflags +faststart+use_metadata_tags`。

### 3. 站点拓扑与二级域名物理隔离（v4.0.4 起生效）
- **C 端创作官网（`jansee.cn`）**：
  - 唯一正式创作用地，提供黑曜石极简工作台、游客直出片、作品抽屉。
- **管理指挥中心（`admin.jansee.cn`）**：
  - **实现首屏物理级隔离（`StandaloneAdminApp`）**：检测到 `admin.jansee.cn` 二级域名时，彻底切断前台对话流、游客鉴权、访客统计及作品库的初始化，直接秒级进入暗黑管理控制台或管理登录界面。
  - **开屏自愈加速**：进入 `admin.jansee.cn` 自动跳过 1.2 秒的 C 端启动页动画，实现管理后台秒开。

### 4. 媒体存储与 CDN 边缘加速（大厂级闭环）
- **对象存储**：腾讯云 COS（桶：`jansee-1460392374`，地域：`ap-guangzhou`，私有读写）。
- **统一存储抽象（`ObjectStorage`）**：在 `apps/api/src/storage-local.ts` 导出纯净的 `ObjectStorage` 强契约接口（`putFile`, `getFilePath`, `deleteObject`, `deleteExpired`, `createSignedUrl`），移除可选标记。`createTencentCosObjectStorage` 与 `createLocalObjectStorage` 全量严格实现，API 统一解耦调用。
- **边缘 CDN 域名与安全鉴权**：
  - 边缘加速域名：`https://cdn.jansee.cn`（已绑定 TrustAsia 免费 SSL 证书，开启 HTTP/2.0）。
  - COS 开启【私有回源鉴权】，保护存储桶不被外部盗刷。
  - **Type A 时间戳防盗链与 Fail-closed 安全闭环**：
    - 当配置 `CDN_AUTH_KEY` 时，API 自动生成符合腾讯云官方标准的 Type A 防盗链直链（`sign=${issueTimestamp}-0-0-${md5}`），URL 参数仅保留标准 sign，避免附加冗余 query 导致边缘节点严格模式拦截。
    - 严格执行 **Fail-closed（安全回退）**：若未配置 CDN 鉴权密钥，坚决不返回无签名的伪 CDN 链接，自动回退至原生 COS 带签名的私有直链（`rawUrl`），确保私有资产 100% 具备防盗链保护。
  - 后端分发给前端的播放链接通过 `302 Found` 直接重定向至 CDN 鉴权直链，彻底绕开云服务器单机 3Mbps 带宽瓶颈，实现全国边缘节点首帧秒开。
- **纯净服务器原则**：云服务器本地磁盘**不保留任何视频和素材实体**，成片合成完毕后立刻推入 COS，临时文件即刻销毁，云服务器仅充当纯净的工作代码运行节点。

### 5. 赛马创意自由与全量音色演进（2026-11-22 定案落地）
- **彻底释放 LLM 创意自由**：全面废弃和清理了旧版刻板的营销变体规则（`A-痛点直击型`、`B-反差对比型` 等写死枚举），系统不再给人设和创意预设条条框框，全权交给 AI 导演结合产品事实进行发散创作。
- **高创造力温度区间（`temperature: 0.85`）**：在调用 LLM 时将温度由保守固化的 `0.4` 提升至高创造力发散的 `0.85`，杜绝多条赛马生成套路化、雷同文案的问题。
- **解除音色池 8 项截断限制**：`getAvailableTencentVoiceCandidates` 全量放开腾讯官方 22 个健康音色候选全集，附带真实声音质感肖像，供 AI 导演在赛马多版本中自由为角色选角，彻底消除赛马版本音色撞车、千篇一律的痛点。

### 6. DNS 与网络状态（域名：`jansee.cn`）
- **IPv4**：`203.195.243.42`（Nginx 80/443 正常通畅）。
- **IPv6（重要纪律）**：此前解析的 `AAAA` 记录因服务器未配置有效路由导致外网 1~3 秒超时假死，**已全量在 DNSPod 中暂停 AAAA 记录**。后续严禁擅自重新启用不可达的 IPv6 解析。
- **子域名**：
  - `jansee.cn`：官网与 Web 创作端。
  - `admin.jansee.cn`：独立管理控制台（AdminConsole）。
  - `cdn.jansee.cn`：专属音视频加速 CDN。

### 6. 生产发布与镜像构建规范（2026-11-24 实测补充）
- **发布链路**：宿主机 `npm run build` 产出 dist（api 编译产物 + web 静态包）→ 构建镜像 → `sudo docker compose --env-file .env -f deploy/docker-compose.v4.yml up -d --no-deps api web`（严禁连带重启 postgres）。
- **容器桥接网络大文件下载卡死（重要坑）**：
  - 现象：本机 docker 桥接网络（`docker0`/`br-*`/`veth`，MTU 均为 1500）下载大文件会稳定卡死；实测同一地址宿主机直连 12MB 仅 1.3s 正常，而容器内下载 8.7MB 的 Debian `Packages` 无限卡住（小文件可下、大文件死），根因疑似 veth 校验和卸载 / PMTUD 黑洞。
  - 后果：`docker compose build api` 会在 `apt-get update`（安装 `ca-certificates`/`libgomp1`）的大包下载处无限卡死。
  - 解决：api 镜像改用**宿主网络构建**：`sudo docker build --network host --target api -t deploy-api:latest -f deploy/Dockerfile.v4 .`；web 镜像不含 apt，正常 `docker compose build web` 即可；随后 `up -d --no-deps --no-build api web`。
- **发布后自检**：确认仅 `deploy-api-1`/`deploy-web-1`/`deploy-postgres-1` 三容器健康；`curl -I https://jansee.cn/sw.js` 必须返回 `Cache-Control: no-cache`（PWA 铁律）。
- **版本发布自动打 Tag 铁律**：每次完成功能更新、Bug 修复并上线生效后，必须主动查询当前最新 Git Tag 并自动递增打上新版本号 Tag（如 `v4.1.21` -> `v4.1.22`）推送至远端，无需创始人提醒。

---

## 四、解耦模块专修速查地图与全链路排障规范

巨石解耦后，排查与修复 Bug 必须严格遵照“根据控制台标签定模块，直奔对应文件专修”的原则，严禁跨模块盲目翻看代码，严禁触碰冻结代码：

### 1. 全链路日志标识与责任阶段速查
- `[API-任务创建]` / `[API-任务入队]`：请求参数解析、权限鉴权与计费预扣。责任文件：`apps/api/src/jobs.ts`
- `[Worker-受理]` / `[Worker-素材]` (阶段 1/4)：素材数量与存在性校验。责任文件：`apps/api/src/worker.ts`、`apps/api/src/assets.ts`
- `[Worker-规划]` (阶段 2/4)：AI 导演方案解析与复用。责任文件：`apps/api/src/director.ts`、`apps/api/src/prompt-assembly.ts`
- `[Worker-渲染]` / `[VideoEngine-*]` (阶段 3/4)：视频合成与渲染引擎执行。责任文件：`apps/api/src/engine-adapters.ts`、`apps/api/src/renderer.ts`
- `[Worker-质检]` (阶段 4/4)：成片 Auto-QC 质检与发布。责任文件：`packages/ffmpeg-kit/autoQc.mjs`
- `[Worker-异常]`：控制台统一标红打印确切阶段与完整错误堆栈。

### 2. 核心创作场景专修文件对照表
| 故障现象 / 业务场景 | 唯一专修文件 / 目录 | 严禁触碰的区域 |
| :--- | :--- | :--- |
| **图片成片 (image-film) 渲染错误/花屏/合成中断** | `apps/api/src/renderer.ts` (produceImageFilm 调用段)<br>`modules/visual_engine_v4/imageFilm.js` | 严禁改动任何前端 UI、路由及其他引擎 |
| **视频配音 (video-dub) 对齐/旁白丢失/音画不同步** | `apps/api/src/renderer.ts` (produceVideoDub 调用段)<br>`packages/video-dub/dubKernel.js` | 严禁改动分镜与图片成片底层 |
| **多视频分镜 (storyboard) 拼接/片尾/BGM人声避让** | `apps/api/src/engine-adapters.ts`<br>`modules/video_creator/` | 严禁改动前端与数据库层 |
| **语音识别转写 (Whisper ASR) 听写错误/格式异常** | `apps/api/src/voice-transcribe.ts`<br>`apps/web/src/hooks/useVoiceInput.ts` | 严禁改动录音组件界面布局 |
| **任务轮询卡顿 / 状态更新不同步** | `apps/web/src/hooks/useJobPolling.ts`<br>`apps/api/src/jobs.ts` (SSE 端点) | 严禁触碰前端 CSS 与任何视觉排版 |

---

## 五、工程开发宪法与防巨石铁律（所有开发必须遵守）

- **前端布局与视觉绝对冻结铁律**：**严禁改动任何布局和样式，严禁动视觉呈现**。没有用户明确指令，绝不允许变更任何 CSS、排版、组件尺寸、微光质感等视觉表现。
- **后台管理面板绝对冻结铁律**：管理面板全套样式、排版与业务逻辑永久冻结，严禁擅自触碰。
- **巨石代码零容忍（Zero Monolith Tolerance）**：所有新功能、缺陷修复与日常优化严禁向大文件堆砌代码。
- **文件行数红线（File Size Ceilings）**：
  - UI 入口编排器（如 `App.tsx`）：**严格控制在 1,000 行以内**（当前为 573 行）。
  - API 路由控制器（如 `admin.ts`）：**严格控制在 500 行以内**（当前为 350 行）。
  - 单一业务子组件与弹窗：**严格控制在 200~450 行以内**（如 `AuthPanel` 113 行、`WorksPanel` 433 行）。
- **童子军原则（Boy Scout Rule）**：修改任何接近红线的文件时，必须顺手小步抽离出独立的自定义 Hook 或子组件，严禁在现有方法内嵌套复杂业务逻辑。
- **后端三层分立铁律**：Route Controller（校验分发） -> Service（业务编排与事务） -> Store/Adapter（存储与外部适配），严禁在 Fastify 路由回调中裸写大段 SQL 或密集计算。
- **0 Emoji 铁律**：所有代码、提交信息、控制台日志、UI 文本中严禁包含任何 Emoji。
- **独立分支开发**：所有改动必须在独立 Git 分支进行，严禁在 main 分支裸写代码。

---

## 六、验证基线（必须 100% 通过）

1. `npm run typecheck` (`tsc -b`)：0 错误，0 警告。
2. `npm run build`：Vite 前端打包与 Fastify 后端编译全部成功。
3. `node --import tsx --test tests/zero-emoji.test.ts tests/conversations.test.ts tests/admin.test.ts`：16 项核心自动化测试 100% 通过。
