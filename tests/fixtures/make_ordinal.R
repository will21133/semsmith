# Reference values for ordinal variables (WLSMV), made with the R package lavaan.
#   Rscript make_ordinal.R      writes ordinal.json into this folder
# observed.information = "h1" keeps the usual sandwich standard errors (Mplus, lavaan before 0.7); lavaan 0.7 puts the
# Hessian of the discrepancy in the middle by default.
# Without R on the computer the same script runs in webR (npm package "webr").
library(lavaan); library(jsonlite)
set.seed(2027)
cut_at <- function(x, at) as.integer(cut(x, c(-Inf, at, Inf)))
make <- function(n, load, at, extra = function(f, d) d) {
  k <- length(load); S <- matrix(.45, k, k); diag(S) <- 1; f <- matrix(rnorm(n * k), n) %*% chol(S); d <- list()
  for (j in seq_len(k)) for (i in seq_along(load[[j]])) { l <- load[[j]][i]; d[[paste0(letters[j], i)]] <- cut_at(l * f[, j] + sqrt(1 - l^2) * rnorm(n), at(j, i)) }
  as.data.frame(extra(f, as.data.frame(d)))
}
five <- function(j, i) c(-1.4, -.6, .3, 1.1) + .1 * i; two <- function(j, i) .3 * (i - 2); skew <- function(j, i) c(.2, .7, 1.1, 1.5, 1.9, 2.3) - .1 * j; three <- function(j, i) c(-.5, .9)
L <- list(c(.8, .7, .6, .75), c(.85, .65, .7), c(.7, .8, .6))
data <- list(
  five = make(400, L, five), two = make(500, L, two), skew = make(350, L[1:2], skew),
  mixed = make(400, L, three, function(f, d) { d$c1 <- round(3 + 1.5 * f[, 3] + rnorm(nrow(d)), 2); d$c2 <- round(50 + 8 * f[, 3] + 6 * rnorm(nrow(d)), 1); d$c3 <- NULL; d }),
  x = make(450, L, five, function(f, d) { d$age <- round(35 + 9 * rnorm(nrow(d)) + 3 * f[, 1]); d$sex <- rbinom(nrow(d), 1, .5); y <- .5 * f[, 2] + .3 * d$sex + rnorm(nrow(d)); d$buy <- cut_at(y, c(.2)); d$often <- cut_at(.4 * f[, 1] + .02 * (d$age - 35) + rnorm(nrow(d)), c(-.8, .1, 1)); d$spent <- round(100 + 20 * y + 15 * rnorm(nrow(d))); d }))
data$rare <- make(120, list(c(.9, .8, .85), c(.9, .8, .85)), function(j, i) if (i == 1) 1.9 else .4)
data$gaps <- { d <- make(300, L, five); d$a4 <- 6L - d$a4; for (v in names(d)) d[[v]][sample(300, 6)] <- NA; d }
data$big <- make(700, rep(list(c(.8, .7, .6, .75, .5)), 5), five)
cfa3 <- "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3"
cases <- list(
  list("five", cfa3), list("two", cfa3), list("skew", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3"),
  list("five", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3\nB ~ a*A\nC ~ b*B + c*A\nab := a*b\ntotal := a*b + c"),
  list("five", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\na1 ~~ a2\nA ~~ 0*B"),
  list("mixed", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2"), list("mixed", "C =~ c1 + c2 + b1\nB =~ b2 + b3 + a1"),
  list("x", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nA ~ age + sex\nB ~ A + sex"),
  list("x", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nB ~ A\nbuy ~ B + A + sex\noften ~ A + age"),
  list("x", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nB ~ A\nbuy ~ B + sex\nspent ~ buy + A + age"),
  list("x", "often ~ age + sex\nbuy ~ often + age"),
  list("x", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nB ~ A + age + sex\nA ~~ age + sex\nage ~~ sex"),
  list("rare", "A =~ a1 + a2 + a3\nB =~ b1 + b2 + b3"), list("gaps", cfa3),
  list("five", "A =~ 1*a1 + k*a2 + k*a3 + a4\nB =~ NA*b1 + b2 + b3\nB ~~ 1*B\nC =~ c1 + c2 + c3\nA ~~ 0.3*C"),
  list("big", paste(sapply(letters[1:5], function(l) paste0(toupper(l), " =~ ", paste0(l, 1:5, collapse = " + "))), collapse = "\n")))
num <- function(x) if (is.null(x)) NULL else signif(unname(as.numeric(x)), 11)
one <- function(q) {
  d <- data[[q[[1]]]]; nm <- setdiff(lavNames(q[[2]], "ov.nox"), c("age", "sex")); ord <- nm[sapply(nm, function(v) length(unique(d[[v]])) < 10)]
  f <- sem(q[[2]], d, ordered = ord, estimator = "WLSMV", auto.cov.y = FALSE, observed.information = "h1")
  e <- parameterEstimates(f, standardized = TRUE); s <- lavInspect(f, "sampstat"); fm <- fitMeasures(f); m <- tryCatch(modindices(f, sort. = TRUE), error = function(z) NULL); if (!is.null(m)) m <- head(m[is.finite(m$mi), ], 15)
  list(data = q[[1]], model = q[[2]], ordered = I(ord), wls_obs = num(lavInspect(f, "wls.obs")), wls_names = I(names(lavInspect(f, "wls.obs"))), gamma = num(diag(lavInspect(f, "gamma"))), gamma_sum = num(sum(lavInspect(f, "gamma")^2)), n = lavInspect(f, "nobs"),
    est = data.frame(lhs = e$lhs, op = e$op, rhs = e$rhs, est = signif(e$est, 10), se = signif(e$se, 10), std = signif(e$std.all, 10)),
    fit = as.list(signif(unclass(fm), 11)), r2 = as.list(signif(lavInspect(f, "rsquare"), 10)), mi = if (is.null(m)) NULL else data.frame(lhs = m$lhs, op = m$op, rhs = m$rhs, mi = signif(m$mi, 9), epc = signif(m$epc, 9)))
}
out <- list(lavaan = as.character(packageVersion("lavaan")), data = lapply(data, as.list), cases = lapply(cases, one))
writeLines(toJSON(out, auto_unbox = TRUE, digits = NA, na = "null", null = "null"), if (dir.exists("tests/fixtures")) "tests/fixtures/ordinal.json" else "ordinal.json")
