# Semsmith：免费开源的结构方程模型软件（Amos 替代品）

在 Mac 和 Windows 上画路径图做结构方程模型（SEM），估计值和拟合指标立刻显示。结果与 R 的 lavaan 一致，并自带 MCP 服务器，可以让 AI 助手和你一起分析。

[下载](https://github.com/will21133/semsmith/releases/latest) · [English](../README.md)

![Semsmith 界面](images/screenshot.jpg)

## 为什么做它

Amos 只有 Windows 版，而且按年租用。免费的 lavaan 很好，但要写 R 代码。Semsmith 让你画图建模，按 lavaan 的方法计算，再给出论文要用的表格、路径图和文字。

## 能做什么

- **画图或写语法**：左边勾选一个量表的题目，点“新建潜变量”；从一个变量拖到另一个就画出路径。也可以直接写 lavaan 语法，两边同步。
- **模型**：验证性因子分析（CFA）、二阶因子、路径分析、中介（并行、链式）、完整 SEM、等值约束、自定义参数（如 `ab := a*b`）。
- **估计方法**：最大似然；稳健 ML（Satorra–Bentler）；FIML（利用有缺失的行）。χ² 可选 N（lavaan、Mplus）或 N − 1（Amos、LISREL）。
- **Bootstrap 自助法**：所有参数以及直接、间接、总效应的置信区间。
- **拟合指标**：χ²、CFI、TLI、RMSEA（90% 区间）、SRMR、GFI、NFI、AIC、BIC。
- **信度和效度**：Cronbach α、组合信度 CR、AVE、Fornell–Larcker、HTMT。
- **多组路径比较**：路径在男女、不同学校等组之间是否不同，既总体检验，也逐条检验。
- **数据检查**：提示缺失值代码、反向题和异常行（马氏距离）。
- **多组测量不变性**：构型、弱、强、严格不变，以及潜变量均值差异。
- **模型比较**：嵌套模型的 χ² 差异检验、修正指数、残差相关。
- **说人话的提醒**：模型不可识别、不收敛、负方差、样本太小、缺失值丢了多少行、数据非正态。
- **数据**：Excel、CSV、**SPSS .sav**，或论文里的协方差 / 相关矩阵。
- **导出**：Word（文字、三线表、路径图）、Excel、PNG、SVG，以及能复现结果的 R 脚本。

离线可用，数据只留在你的电脑上。

## 安装

在[发布页](https://github.com/will21133/semsmith/releases/latest)下载：苹果芯片选 `arm64.dmg`，Intel Mac 选 `x86_64.dmg`，Windows 选 `x64-setup.exe`。应用没有付费签名：Mac 第一次打开时到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。

## 三步画出第一个模型

1. **打开数据**（或点“试试示例”）：每人一行，第一行是变量名。
2. **新建潜变量**：左边勾选一个量表的题目，点“新建潜变量”，改名字。每个量表重复一次。
3. **画路径**：把鼠标移到潜变量上，拖动箭头到另一个。右边看拟合，“结果”页有表格和可以放进论文的文字。

做中介分析时，在“自助法”里选 5000 次。

## 和 AI 助手一起用（MCP）

在应用里点“连接 AI”，复制配置到 Claude 等助手。然后可以说：

> 用 ~/Downloads/survey.sav 建一个 Semsmith 项目。信任由 T1–T4 测量，满意度由 S1–S3 测量，忠诚度由 L1–L3 测量。先检查测量模型。

> 满意度是否中介了信任对忠诚度的影响？用 5000 次自助抽样，并写出结果段落。

数字都由 Semsmith 的引擎算出，不是语言模型编的。AI 只能看到变量名、汇总统计和结果，看不到每一行数据。

## 准确性

测试把 Semsmith 与 **lavaan 0.7** 在经典数据上逐项比较（Holzinger & Swineford 1939、Bollen 政治民主等）：参数和标准误相差不超过 0.0002，χ² 不超过 0.001，拟合指标不超过 0.0001。

## 常见问题

**数字会和 Amos 一样吗？** 默认与 lavaan 相同。Amos 计算 χ² 时用 N − 1，在“估计方法”里选“N − 1”即可。

**李克特量表可以用吗？** 可以，按连续变量处理，和 Amos 一样。偏态明显时请用稳健 ML 或自助法。暂不支持 WLSMV。

**能打开 .amw 文件吗？** 不能，请重新画一遍，或用语法输入。

**不支持什么？** 形成型潜变量、潜变量交互、多层模型、PLS-SEM。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

GPL-3.0-or-later。
