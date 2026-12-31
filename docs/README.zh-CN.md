# Semsmith：画图做结构方程模型

给不想写代码的人用的结构方程模型软件。把模型画出来，估计值和拟合指标就直接显示在图上。免费，打开网页就能用，也有 Mac、Windows 和 Linux 版。

[**在线使用**](https://will21133.github.io/semsmith/online/?lang=zh) · [**下载**](https://github.com/will21133/semsmith/releases/latest) · [数字是怎么核对的](https://will21133.github.io/zh/checks/) · [English](../README.md)

![带估计值的路径图、可以放进论文的结果文字、三个模型的比较](images/demo-zh.gif)

Amos 几十年来都是这么做的，但只有 Windows 版，还要按年付费。免费的 lavaan 很好，但得会 R。Semsmith 介于两者之间：像 Amos 一样画，按 lavaan 的方法算。

第一个模型只要三步：

1. 打开数据：Excel、CSV 或 SPSS，每人一行。
2. 勾选一个量表的题目，点“新建潜变量”。每个量表做一次。
3. 在潜变量之间拖出箭头。

题目只有几个选项，或者只有“是 / 否”？在“估计方法”里选“有序选项（WLSMV）”。它直接按选项来算，不把选项当成连续的分数。

画箭头之前先看测量模型。题目测得不准，路径就没有意义；“结果”页有载荷、信度、AVE 和 HTMT 可以检查。做中介就打开自助法，看间接效应的置信区间。

想知道某个作用是不是对一部分人更强，用“调节和中介”页。它的做法和 SPSS 的 PROCESS 插件相同：交互项、简单斜率和斜率图、Johnson–Neyman 区间，以及有调节的中介和它的指数。

## 和 lavaan 的数字一致

测试拿经典数据（Holzinger & Swineford 1939、Bollen 的政治民主数据等）在两个程序里各跑一遍：参数和标准误相差不超过 0.0002，χ² 不超过 0.001。[生成参考值的脚本](../tests/fixtures/make_reference.R)就在仓库里，可以自己重跑。还没有直接和 Amos 对过数；Amos 算 χ² 用 N − 1，在“估计方法”里可以选。有序题目用 lavaan 的 WLSMV 对了 16 个模型，从是非题到混有连续变量和控制变量的都有：估计值和 χ² 至少前四位有效数字相同（[脚本](../tests/fixtures/make_ordinal.R)）。标准误采用传统算法，对应 lavaan 的 `observed.information = "h1"`；lavaan 0.7 默认换了另一种公式，数值可能差几个百分点。有序题目的测量不变性（阈值、载荷、截距、残差，步骤依照 Wu 和 Estabrook 2016）和 χ² 差异检验也和 lavaan 对过（[脚本](../tests/fixtures/make_ordinal_groups.R)）。这些都没有和 Mplus 对过数。“调节和中介”页[用 statsmodels 核对过](../tests/fixtures/make_process_reference.py)，没有直接和 PROCESS 对过数。

## 做不了的

PLS-SEM、形成型潜变量、潜变量交互（调节效应用量表得分算，一次一个调节变量）、链式中介加调节、多层模型。用 WLSMV 时，有缺失的行不参与计算；各组路径的比较改用最大似然法；某组没有人选某个选项时，不变性检验也改用最大似然法。遇到这些情况页面上会写明。打不开 `.amw` 文件。JASP 和 jamovi 也是免费的；愿意写几行代码的话，lavaan 几乎什么都能做，Semsmith 可以导出 R 脚本帮你过渡。

## 安装

在[下载页](https://github.com/will21133/semsmith/releases/latest)选文件：M 系列芯片的 Mac 用 `arm64.dmg`，Intel 的 Mac 用 `x86_64.dmg`，Windows 10 / 11 用 `x64-setup.exe`。Linux 有 `.deb`（Ubuntu 22.04 或更新）和 `.AppImage`。

第一次打开时系统会警告，因为我没有买开发者证书。Mac 请到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。安装包由 [GitHub Actions](https://github.com/will21133/semsmith/actions) 用这里的代码公开构建。不用联网，不用注册。只有在你让它检查新版本时才会联网，向 GitHub 问一下版本号，别的什么都不发。

## 配合 AI 助手

如果你在用 Claude 这类支持 MCP 的助手，它可以和你一起建模、检查。它只看得到变量名和汇总统计，看不到每一行数据；数字由 Semsmith 计算，不是语言模型编的。[怎么连接](ai-assistants.zh-CN.md)。不用 AI 也不影响任何功能。

## 常见问题

**李克特量表可以用吗？** 可以。五个或更多选项时，像 Amos 那样当连续变量处理是常见做法，偏态明显就用稳健 ML 或自助法。选项更少，或只有“是 / 否”时，请选 WLSMV：最大似然法会低估载荷，这时 Semsmith 会提醒你。

**能打开 .amw 文件吗？** 不能，请重新画一遍，或用语法输入。

<details>
<summary><b>完整功能清单</b></summary>

- **画图或写语法**：左边勾选一个量表的题目，点“新建潜变量”；从一个变量拖到另一个就画出路径。也可以直接写 lavaan 语法，两边同步。
- **模型**：验证性因子分析（CFA）、二阶因子、路径分析、中介（并行、链式）、完整 SEM、等值约束、自定义参数（如 `ab := a*b`）。
- **估计方法**：最大似然；稳健 ML（Satorra–Bentler）；FIML（利用有缺失的行）；WLSMV（有序题目：多分格相关、阈值、稳健标准误、调整后的 χ²）。χ² 可选 N（lavaan、Mplus）或 N − 1（Amos、LISREL）。
- **Bootstrap 自助法**：所有参数以及直接、间接、总效应的置信区间。
- **拟合指标**：χ²、CFI、TLI、RMSEA（90% 区间）、SRMR、GFI、NFI、AIC、BIC。
- **信度和效度**：Cronbach α、组合信度 CR、AVE、Fornell–Larcker、HTMT。
- **多组路径比较**：路径在男女、不同学校等组之间是否不同，既总体检验，也逐条检验。
- **调节、中介、有调节的中介**（用量表得分）：交互项的 ΔR²，低、中、高三个水平或两组各自的简单斜率，Johnson–Neyman 区间，条件间接效应和有调节的中介指数（自助法区间），控制变量，稳健标准误（HC3）。
- **数据检查**：提示缺失值代码、反向题和异常行（马氏距离）。
- **多组测量不变性**：构型、弱、强、严格不变（有序题目用 WLSMV，另加阈值一步），以及潜变量均值差异。
- **模型比较**：嵌套模型的 χ² 差异检验（稳健 ML 用校正后的，WLSMV 用 Satorra 2000 的方法）、修正指数、残差相关。
- **说人话的提醒**：模型不可识别、不收敛、负方差、样本太小、缺失值丢了多少行、数据非正态。
- **数据**：Excel、CSV、**SPSS .sav**，或论文里的协方差 / 相关矩阵。
- **导出**：Word（文字、三线表、路径图）、Excel、PNG、SVG，以及能复现结果的 R 脚本。

离线可用，数据只留在你的电脑上。

</details>

## 从源码运行

需要 Node.js 22.18 或更新版本。

```bash
git clone https://github.com/will21133/semsmith.git
cd semsmith && npm install
npm run app     # 在浏览器里打开
npm test
```

## 怎么做出来的

我是学生，开发时大量借助了 AI 编程工具，提交记录里都看得到。统计部分不靠“相信我”：每种估计方法都和 lavaan 对照测试。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0](../LICENSE)。引用请用[这个文件](../CITATION.cff)。
