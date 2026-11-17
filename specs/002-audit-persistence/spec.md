# Feature Specification: 审计持久化 Sink（v0.1.1 增量）

<!-- AIGC-WM:AICOMPANYMCP-20261118-SPEC002-001 -->

> **AIGC 标注（第 1 层 · 可见标签）**：本文由 AI 生成，须经人工复核批准后方可进入 `/plan`。
> **AI-generated content — human approval required before `/plan`.**

**Feature Branch**: `002-audit-persistence`
**Created**: 2026-11-18
**Status**: Draft — SDD Step 1 (`specify`) 产物，澄清已于 2026-11-18 完成（见 Clarified Decisions），待人工评审
**Protocol Target**: 与 spec 001 一致——MCP `2026-07-28`（无状态版）为主目标；本特性不改变协议行为
**Input**: 维护者指令（2026-11-18）：为 v0.1 增补可配置的审计持久化 sink（JSONL 文件、默认关闭），按 SDD 阶段分五批执行循环，converge 后 CHANGELOG 记 0.1.1（不发 Release、不 npm publish）
**Baseline**: `specs/001-core-mcp-server/spec.md`（FR-001..FR-016 / AT-001..AT-013，全部 GREEN）

| 元数据（第 2 层） | 值 |
| --- | --- |
| 生成器 | CodeBuddy |
| 审计追踪 ID | `AICM-SDD-20261118-SPEC002-001` |
| 规范基线 | `github/spec-kit` `templates/spec-template.md` |
| 复核状态 | 待人工复核 |

<!-- AIGC-WM hidden watermark (layer 3): AICOMPANYMCP-20261118-SPEC002-001. Generated content; verify against 001 spec baseline before relying on any status claim. -->

## 0. Scope & Non-goals

**In scope (002)**：为审计记录新增一个**可选、默认关闭**的 JSONL 文件持久化 sink。启用后，每条内存审计记录以一行 JSON 追加写入宿主指定文件，记录形状与 v0.1 完全一致；关闭时行为与 spec 001 逐字段等价（FR-008 语义不变）。

**Non-goals**（明确不做）：

- 不引入数据库、网络 sink（syslog / HTTP）、遥测或第三方持久化依赖（保持零网络、零 LLM 契约）。
- 不做日志轮转、大小上限、压缩归档或历史记录迁移。
- 不持久化原始输入——落盘内容只有掩码后的输入摘要（FR-015 语义延续）。
- 不改变任何工具响应契约：sink 是旁路，`company_route` / `company_spec_validate` / `company_execute_decision` 的响应结构与 001 一致。
- 不做多进程/多实例并发写协调（目标场景是单进程 stdio 宿主）。
- 不提供审计检索/查询 API（消费方直接读 JSONL 文件）。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 启用 JSONL 审计持久化 (Priority: P1)

宿主运营者通过环境变量启用 sink 后，每次产生审计记录（如已批准的决策执行）都会以一行 JSON 追加落盘，可用于离线追溯与合规留痕。

**Why this priority**：这是 002 的核心价值（Q3 决策遗留缺口）。只实现 US1 即可用最小改动补齐「审计可离线追溯」，且默认关闭保证零回归。

**Independent Test**：以 `AICOMPANY_AUDIT_SINK=jsonl` 与指向临时文件的 `AICOMPANY_AUDIT_PATH` 启动 stdio 服务器，调用 `company_execute_decision`（携带批准令牌），断言目标文件恰好新增一行 JSON，且逐字段等于响应内返回的 `AuditRecord`。

**Acceptance Scenarios**:

1. **Given** sink 已启用且目标文件为空，**When** 执行一次已批准的变更型调用，**Then** 文件恰好新增一行，该行解析后与响应内 `AuditRecord` 的 `trace_id`、`timestamp`、`actor`、`action`、`aigc`、`masked_input_digest` 完全一致。
2. **Given** sink 已启用且文件已有既有内容，**When** 连续执行多次审计动作，**Then** 每次恰好追加一行，既有内容不被截断或改写（append-only）。

---

### User Story 2 - 故障隔离与启动校验 (Priority: P2)

sink 故障不得影响治理主链路：调用期写失败时响应照常返回（旁路降级），配置期目标非法时快速失败并给出稳定错误码，避免「静默丢审计」或「响应被阻塞」两种极端。

**Why this priority**：依赖 US1 的 sink 存在才可测试；是运维信任的关键，但价值在 US1 之后显现。

**Independent Test**：启用 sink 后将目标文件替换为不可写对象，再执行调用，断言工具响应字段集与 sink 关闭时一致、进程存活、stderr 出现含 `trace_id` 的单行诊断；另以非法路径启动，断言启动失败且错误码为 `COMPANY_006`。

**Acceptance Scenarios**:

1. **Given** sink 启用且调用期写失败（目标变为不可写），**When** 执行已批准决策，**Then** 工具响应的字段集与 sink 关闭时相同（含内存 `AuditRecord`），协议流不中断，进程保持可用，且 stderr 输出一行含该 `trace_id` 的写失败诊断。
2. **Given** `AICOMPANY_AUDIT_PATH` 指向目录、不存在父目录或不可写目标，**When** 服务器初始化 sink，**Then** 启动失败并返回 `COMPANY_006`（AuditSinkUnavailable），不进入服务循环。

---

### User Story 3 - 隐私前置与受控沙箱修订 (Priority: P3)

落盘内容永不包含原始输入（只有掩码摘要）；文件写入能力被收敛到唯一实现点，沙箱契约以显式、可评审、反向验证过的豁免方式修订，其余模块的零 fs/零网络/零子进程契约不变。

**Why this priority**：隐私与安全是治理组件的底线，但其断言依赖 US1 的落盘行为与 US2 的错误码；放最后，作为合规护栏批次。

**Independent Test**：以含 PII 样式的输入触发持久化，断言落盘行含 `masked_input_digest` 且不含任何原始 PII 子串；运行静态扫描与运行时拦截套件，断言除唯一豁免实现外零越界，并经缺陷注入确认断言非空转。

**Acceptance Scenarios**:

1. **Given** 输入含邮箱/手机号样式 PII，**When** 执行并持久化，**Then** 落盘行含 `masked_input_digest` 且不含任何原始 PII 子串。
2. **Given** 完整测试套件与静态扫描，**When** 运行 `npm run sandbox:scan` 与沙箱运行时拦截测试，**Then** 除审计 sink 唯一实现文件外零 `fs`/网络/子进程访问，且缺陷注入（在非豁免模块加文件写）使扫描 FAIL。
3. **Given** 未配置 sink 的默认启动，**When** 执行治理调用，**Then** 不产生任何宿主文件写入，001 契约的既有行为全部不变（FR-008 内存语义保持）。

---

### Edge Cases

- **目标文件不存在**：启用时由 sink 创建文件（含内容写入），但**不**自动创建缺失的父目录——父目录缺失按 FR-021 启动失败处理（保持确定性，避免隐式 mkdir 副作用）。
- **目标文件已有非 JSONL 内容**：sink 只做追加，不校验、不改写既有内容（append-only 语义）。
- **JSON 序列化失败**（理论上不可达，记录形状为纯数据）：按 FR-020 写失败路径降级，不阻塞响应。
- **磁盘满 / 权限被运行中撤销**：按 FR-020 调用期写失败降级，进程存活。
- **`AICOMPANY_AUDIT_SINK` 取未知值**：按 FR-021 启动失败（配置拼写错误必须 fail-fast，不得静默回退到关闭）。
- **重复的 `trace_id`**：v0.1 的序号 + 时间戳构造在单进程内已唯一；002 不引入跨进程唯一性承诺（Non-goals）。

## Requirements *(mandatory)*

### Functional Requirements（EARS 语法；`the server shall …`）

编号沿用仓库级唯一命名空间：FR 从 001 已用的 FR-016 之后起（FR-017+），AT 从 AT-013 之后起（AT-014+）；契约门禁的 FR→AT 与 AT→测试映射按仓库级唯一 ID 机械核对。

- **FR-017**: While no audit sink is configured, the server shall return audit records in memory only and shall not create, append to, or otherwise modify any host file.（spec 001 FR-008 内存语义为默认，保持不变；Clarified Decisions Q1）
- **FR-018**: When `AICOMPANY_AUDIT_SINK=jsonl` and `AICOMPANY_AUDIT_PATH=<path>` are configured, the server shall append exactly one JSON line per audit record to the target file, and each line shall parse to an object whose fields are exactly the v0.1 `AuditRecord` fields (`trace_id`, `timestamp`, `actor`, `action`, `aigc` with `label` and `watermark`, `masked_input_digest`).（Clarified Decisions Q1）
- **FR-019**: While persisting an audit record, the server shall write only the masked input digest and shall never write raw host input or unmasked PII to the sink target.（FR-015 掩码前置语义延续）
- **FR-020**: If a sink write fails at call time (e.g., the target becomes unwritable after startup), the server shall complete the tool response with the in-memory audit record exactly as in the sink-disabled case, keep the protocol stream and process operational, and emit a single-line diagnostic to stderr containing the record's `trace_id`.（sink 为旁路；stderr 不占用 stdio 协议帧）
- **FR-021**: When the audit sink configuration is invalid at startup (unknown `AICOMPANY_AUDIT_SINK` value, target path is a directory, parent directory does not exist, or the target is not writable), the server shall fail startup with the stable error code `COMPANY_006` (AuditSinkUnavailable) — surfaced as a nonzero process exit with the error code on stderr — and shall not begin serving requests.（新增错误码注册进 `company://error-codes`；可观察通道钉死为「非零退出码 + stderr」，不依赖尚未建立的请求/响应通道）
- **FR-022**: The server shall restrict filesystem-write capability to the single audit sink implementation: while this spec amends the sandbox contract of FR-006 for that one implementation behind an explicit, reviewable exemption, the server shall keep every other module free of filesystem, network, subprocess, and LLM access, and the server shall ship a static scan whose reverse-verified assertions fail when any module outside the exemption accesses those capabilities.（Clarified Decisions Q4；主语统一为 the server，满足 EARS 系统主体约束）

### Key Entities *(include if feature involves data)*

- **AuditSink**：审计持久化抽象；默认实现为「不落盘」（v0.1 语义），唯一 fs 实现为 JSONL 文件 sink。
- **AuditRecord**：形状与 001 完全一致（`trace_id`、UTC 时间戳、`actor`、`action`、AIGC 标注、掩码输入摘要）；002 不新增或修改字段。
- **SinkTarget**：JSONL 文件路径；启用即校验（FR-021），运行期写失败按 FR-020 降级。
- **ErrorCode `COMPANY_006`**：AuditSinkUnavailable——sink 配置非法或初始化失败的唯一对外错误码。

## ATDD Acceptance Contract

ATDD 规则沿用 `docs/development-method.md`：下表每条 `AT-*` 在进入 `implement` 之前必须先写成**可执行且预期失败**的测试并独立提交（`test: AT-0NN red-first …`），测试转绿后方可声称对应 FR 完成。本契约全部条目起始状态为 `RED-PENDING`。

| Scenario | Covers | Given / When / Then | Test layer | Status |
| --- | --- | --- | --- | --- |
| AT-014 | FR-017 | Given 未配置 sink 的默认启动 / When 执行治理调用 / Then 响应含内存 AuditRecord、目标位置无任何新文件，001 契约既有行为全部不变 | audit persistence | RED-PENDING |
| AT-015 | FR-018 | Given `AICOMPANY_AUDIT_SINK=jsonl`、指向空文件的 `AICOMPANY_AUDIT_PATH`，且服务以非只读模式运行并持有 elicitation 批准令牌 / When 执行一次已批准的变更型决策 / Then 目标文件恰新增一行，逐字段等于响应内 AuditRecord | audit persistence | RED-PENDING |
| AT-016 | FR-018 | Given sink 已启用且文件已有既有内容 / When 连续执行多次审计动作 / Then 每次恰追加一行且既有内容不被截断或改写（append-only） | audit persistence | RED-PENDING |
| AT-017 | FR-019 | Given 含邮箱/手机号样式 PII 的输入 / When 执行并持久化 / Then 落盘行含 `masked_input_digest` 且不含任何原始 PII 子串 | privacy | RED-PENDING |
| AT-018 | FR-020 | Given sink 启用且调用期目标不可写 / When 执行已批准决策 / Then 响应字段集与 sink 关闭时一致、进程与协议流存活、stderr 出现含该 trace_id 的单行诊断 | fault isolation | RED-PENDING |
| AT-019 | FR-021 | Given 非法 sink 配置（未知 sink 值 / 目标为目录 / 父目录缺失 / 目标不可写） / When 服务器初始化 sink / Then 进程以非零退出码结束且 stderr 含 `COMPANY_006`，不进入服务循环 | error contract | RED-PENDING |
| AT-020 | FR-022 | Given 完整测试套件与静态扫描 / When 运行沙箱静态扫描与运行时拦截 / Then 除审计 sink 唯一实现文件外零 fs/网络/子进程访问，且缺陷注入使扫描 FAIL | sandbox | RED-PENDING |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: FR-017..FR-022 → AT-014..AT-020 覆盖率 100%，由契约门禁按仓库级唯一 ID 机械核对（与 001 契约共存无孤儿、无重复）。
- **SC-002**: 001 契约零回归——存量套件（当前 72 个测试）在默认路径下全部保持绿，AT-001..AT-013 语义逐条不变。
- **SC-003**: 每条新 `AT-*` 在实现开始前存在机器可验证的红灯（独立提交 `test: AT-0NN red-first …`，红灯证据可从提交历史复现）。
- **SC-004**: 持久化路径 PII 泄漏数为 0——落盘内容仅含掩码摘要，由可执行断言（隐私场景）背书。
- **SC-005**: 沙箱修订受控——豁免清单显式且仅含唯一 sink 实现文件；静态扫描与运行时拦截均经缺陷注入反向验证（注入即 FAIL，非空转通过）。
- **SC-006**: 默认路径零开销——未配置 sink 时冷启动基准（`scripts/bench-cold-start.mjs`）p95 < 200 ms 口径保持不变；启用时写入为 O(1) 行追加，不引入第三方依赖。

## Assumptions

- sink 目标场景是单进程 stdio 宿主（`.vscode/mcp.json` 一类）；HTTP 传输与 sink 组合在 002 范围内语义相同（旁路追加），但不做并发写协调承诺。
- 配置面沿用现有 `AICOMPANY_*` 环境变量约定（与 `AICOMPANY_PROFILE` / `AICOMPANY_READ_ONLY` 同层），stdio 启动经 `mcp.json` 的 `env` 注入；不新增 CLI 参数。
- 审计记录形状不变（六字段）；持久化是旁路，不改变任何工具响应契约。
- AT 编号沿用仓库级唯一命名空间（AT-014 起），FR 从 FR-017 起——契约门禁的 FR→AT 与 AT→测试映射按仓库级唯一 ID 机械核对，跨 spec 复用编号会造成映射歧义。
- 版本目标 0.1.1：converge 达成后 CHANGELOG 记 0.1.1，不发 GitHub Release、不 npm publish（Clarified Decisions Q3）。
- 宪法 §4 与本特性的关系显式调和：CONSTITUTION §4 的「零文件系统写入、副作用须经 elicitation 批准」以 "v0.1" 为版本限定语，本特性面向 0.1.1；审计落盘由**维护者通过配置显式授权**（环境变量声明 sink 目标即运营者意图），不属于工具调用期的隐式副作用，故无需逐调用 elicitation。该调和记入 Clarified Decisions Q4；若维护者认为需要正式的宪法修订记录，于批次 2 评审时补录（宪法修订须由维护者执行，AI 不得代签）。
- 标识符恒为英文；新增源文件遵循仓库现行风格与 GPL-3.0-or-later 项目许可。

## Clarified Decisions（2026-11-18，维护者逐项拍板）

| 问题 | 决策 | 规格落点 |
| --- | --- | --- |
| **Q1** 功能范围 | 审计持久化：可选 JSONL 文件 sink，默认关闭；不引入数据库/网络 sink | FR-017/018 + Non-goals |
| **Q2** 循环批次 | 按 SDD 阶段分五批（specify+clarify → plan → tasks → implement 红灯先行 → converge），每批维护者确认后进入下一批 | 本规格执行方式 |
| **Q3** 版本目标 | converge 后 CHANGELOG 记 0.1.1，不发 Release、不 npm publish | Assumptions |
| **Q4** 沙箱契约修订 | FR-006 的零写盘契约以受控方式修订：显式豁免唯一 sink 实现文件 + 静态扫描白名单 + 反向验证；其余零网络/零 LLM/零子进程语义不变 | FR-022 + AT-020 |

> 决策来源：项目维护者于 2026-11-18 通过澄清问答逐项选定，AI 仅负责记录与落实，未自行拍板。Q4 的规格修订权由维护者本次发起的 spec 002 循环明确授权。

## Traceability to Research

| 决策 | 依据（竞品调研 / 001 基线） | 本规格落点 |
| --- | --- | --- |
| D4 | 治理内建（audit 是治理差异点） | FR-017/018 + US1 |
| D1 | 薄层空位（无控制平面/无数据库） | Non-goals + FR-022 |
| D6 | 安全默认（默认关闭 + 隐私前置） | FR-017/019 + US3 |
| 001 Q3 | 审计仅内存返回的遗留缺口 | 本特性动机 |

## Definition of Done — SDD Step 1

- [x] 001 基线核对完成：FR-008/FR-006/Q3 决策的修订点已显式列出并给出受控路径。
- [x] 四段强制章节齐备（Scenarios / Requirements / Success Criteria / Assumptions）。
- [x] 每条 FR 至少关联一条 AT；仓库级 ID 唯一（FR-017+ / AT-014+）；EARS + Given/When/Then 语法合规。
- [x] 非目标、边界条件显式列出，未用臆造决策填空。
- [x] 澄清问题已由维护者拍板并记录于 Clarified Decisions（2026-11-18）。
- [x] AIGC 三层标注（可见标签 / 元数据 / 隐藏水印）与审计追踪 ID 就位。
- [x] 仓库契约门禁 `scripts/check_repo.py`（多 spec 适配后）本地通过（含反向验证）。
- [ ] **人工评审签字**（由项目维护者完成，AI 不得代签）。

**下一步**：维护者评审本 spec → `/plan`（批次 2：sink 注入架构与沙箱修订方案）→ `/tasks`（批次 3）→ `/implement` 红灯先行（批次 4）→ `/converge` 记 0.1.1（批次 5）。**本步骤不产生任何实现代码。**
