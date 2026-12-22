# Reference results from lavaan for the test suite.
# Run: Rscript tests/fixtures/make_reference.R   (writes the CSV files and reference.json next to this script)
library(lavaan)
library(jsonlite)
args <- commandArgs(trailingOnly = FALSE)
dir <- dirname(sub("--file=", "", args[grep("--file=", args)]))
out <- list(lavaan = as.character(packageVersion("lavaan")), R = R.version.string)

fits <- c("npar","chisq","df","pvalue","baseline.chisq","baseline.df","cfi","tli","nfi","ifi","rni","logl","unrestricted.logl","aic","bic","bic2","rmsea","rmsea.ci.lower","rmsea.ci.upper","rmsea.pvalue","srmr","gfi","agfi","pgfi","mfi","ecvi",
  "chisq.scaled","df.scaled","pvalue.scaled","chisq.scaling.factor","cfi.scaled","tli.scaled","rmsea.scaled","cfi.robust","tli.robust","rmsea.robust","rmsea.ci.lower.robust","rmsea.ci.upper.robust","rmsea.ci.lower.scaled","rmsea.ci.upper.scaled")
pack <- function(fit, syntax, data, mi = FALSE) {
  fm <- fitMeasures(fit)
  fm <- fm[intersect(fits, names(fm))]
  pe <- parameterEstimates(fit, standardized = TRUE)
  keep <- intersect(c("lhs","op","rhs","group","label","est","se","z","pvalue","ci.lower","ci.upper","std.lv","std.all"), names(pe))
  r <- list(syntax = syntax, data = data, fit = as.list(fm), est = pe[, keep], rsq = as.list(lavInspect(fit, "rsquare")))
  if (mi) { m <- modindices(fit, sort. = TRUE); r$mi <- head(m[, c("lhs","op","rhs","mi","epc")], 25) }
  r
}

hs <- HolzingerSwineford1939[, c("school", paste0("x", 1:9))]
write.csv(hs, file.path(dir, "holzinger.csv"), row.names = FALSE)
pd <- PoliticalDemocracy
write.csv(pd, file.path(dir, "democracy.csv"), row.names = FALSE)

hsm <- "visual =~ x1 + x2 + x3\ntextual =~ x4 + x5 + x6\nspeed =~ x7 + x8 + x9"
out$cfa <- pack(cfa(hsm, hs), hsm, "holzinger", TRUE)
out$cfa_wishart <- pack(cfa(hsm, hs, likelihood = "wishart"), hsm, "holzinger")
out$cfa_stdlv <- pack(cfa(hsm, hs, std.lv = TRUE), hsm, "holzinger")
out$cfa_mlm <- pack(cfa(hsm, hs, estimator = "MLM"), hsm, "holzinger")

so <- paste0(hsm, "\ng =~ visual + textual + speed")
out$second <- pack(cfa(so, hs), so, "holzinger")

pdm <- "ind60 =~ x1 + x2 + x3
dem60 =~ y1 + a*y2 + b*y3 + c*y4
dem65 =~ y5 + a*y6 + b*y7 + c*y8
dem60 ~ ind60
dem65 ~ ind60 + dem60
y1 ~~ y5
y2 ~~ y4 + y6
y3 ~~ y7
y4 ~~ y8
y6 ~~ y8"
out$democracy <- pack(sem(pdm, pd), pdm, "democracy", TRUE)

# A path held at a value: the factor keeps its own scale
pdf <- sub("ind60 + dem60", "ind60 + 0.5*dem60", pdm, fixed = TRUE)
out$fixedpath <- pack(sem(pdf, pd), pdf, "democracy")

# Structural paths by group: loadings equal, then the regressions too, then one at a time
gm <- paste0(hsm, "\ntextual ~ visual\nspeed ~ visual + textual")
gf <- function(s, eq) sem(s, hs, group = "school", group.equal = eq, meanstructure = TRUE)
g0 <- gf(gm, "loadings"); g1 <- gf(gm, c("loadings", "regressions"))
one <- sapply(c("textual ~ c(e,e)*visual\nspeed ~ visual + textual", "textual ~ visual\nspeed ~ c(e,e)*visual + textual", "textual ~ visual\nspeed ~ visual + c(e,e)*textual"), function(x) fitMeasures(gf(paste0(hsm, "\n", x), "loadings"), "chisq"))
gp <- standardizedSolution(g0); gu <- parameterEstimates(g0); k <- gu$op == "~"
out$grouppaths <- list(syntax = gm, data = "holzinger", groups = lavInspect(g0, "group.label"), chisq = fitMeasures(g0, "chisq")[[1]], df = fitMeasures(g0, "df")[[1]], equal = fitMeasures(g1, "chisq")[[1]], equal.df = fitMeasures(g1, "df")[[1]], one = unname(one), est = data.frame(lhs = gu$lhs[k], rhs = gu$rhs[k], group = gu$group[k], est = gu$est[k], se = gu$se[k], std = gp$est.std[gp$op == "~"]))
v <- paste0("x", 1:9)
out$mahalanobis <- unname(mahalanobis(hs[, v], colMeans(hs[, v]), cov(hs[, v])))

# Incomplete data
miss <- hs
set.seed(11)
for (v in paste0("x", c(2, 5, 7, 9))) miss[[v]][sample(nrow(miss), 40)] <- NA
miss$x1[miss$x4 > 4.2][1:10] <- NA
write.csv(miss, file.path(dir, "holzinger_missing.csv"), row.names = FALSE, na = "")
out$fiml <- pack(cfa(hsm, miss, missing = "fiml"), hsm, "holzinger_missing", TRUE)
out$listwise <- pack(cfa(hsm, miss), hsm, "holzinger_missing")

# Path model with two mediators (simulated)
set.seed(4)
n <- 250
x <- rnorm(n); w <- 0.3 * x + rnorm(n)
m1 <- 0.5 * x + rnorm(n)
m2 <- 0.3 * x + 0.4 * m1 + rnorm(n)
y <- 0.2 * x + 0.3 * m1 + 0.35 * m2 + 0.2 * w + rnorm(n)
med <- round(data.frame(x, w, m1, m2, y), 5)
write.csv(med, file.path(dir, "mediation.csv"), row.names = FALSE)
mm <- "m1 ~ a1*x
m2 ~ a2*x + d*m1
y ~ cp*x + b1*m1 + b2*m2 + w
ind1 := a1*b1
ind2 := a2*b2
chain := a1*d*b2
total := cp + ind1 + ind2 + chain
ratio := (ind1 + ind2 + chain) / total"
out$mediation <- pack(sem(mm, med, fixed.x = FALSE), mm, "mediation")
out$mediation_mlm <- pack(sem(mm, med, fixed.x = FALSE, estimator = "MLM"), mm, "mediation")

# Measurement invariance by school
gl <- list(configural = NULL, metric = "loadings", scalar = c("loadings", "intercepts"), strict = c("loadings", "intercepts", "residuals"))
out$invariance <- lapply(gl, function(g) {
  f <- if (is.null(g)) cfa(hsm, hs, group = "school", meanstructure = TRUE) else cfa(hsm, hs, group = "school", group.equal = g)
  pack(f, hsm, "holzinger")
})
write_json(out, file.path(dir, "reference.json"), digits = 10, auto_unbox = TRUE, pretty = TRUE, na = "null")
