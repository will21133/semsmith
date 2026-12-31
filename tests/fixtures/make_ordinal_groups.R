# Reference values for ordinal items in several groups and for difference tests (WLSMV), made with lavaan.
# Steps after Wu and Estabrook (2016): the same factors; equal thresholds; equal loadings as well; equal intercepts as
# well; equal residual variances as well. With yes/no items only the last ones can be told apart from the first.
library(lavaan); library(jsonlite)
set.seed(2031)
cut_at <- function(x, at) as.integer(cut(x, c(-Inf, at, Inf)))
make <- function(n, lam, at, mean = c(0, 0), sd = c(1, 1), shift = 0, apart = 0) {
  f <- matrix(rnorm(n * 2), n) %*% chol(matrix(c(1, .5, .5, 1), 2)); f <- sweep(sweep(f, 2, sd, "*"), 2, mean, "+"); d <- list()
  for (j in 1:2) for (i in 1:4) { l <- lam[[j]][i]; y <- l * f[, j] + sqrt(1 - l^2) * rnorm(n); if (j == 1 && i == 2) y <- y + shift; d[[paste0(c("a", "b")[j], i)]] <- cut_at(y, at + apart * c(-.8, .3, .9, 0)[i]) }
  as.data.frame(d)
}
L <- list(c(.8, .7, .6, .75), c(.7, .8, .65, .6)); L2 <- list(c(.8, .7, .6, .75), c(.7, .4, .65, .6))
bind <- function(...) { l <- list(...); do.call(rbind, lapply(seq_along(l), function(g) cbind(l[[g]], g = c("one", "two", "three")[g]))) }
data <- list(five = bind(make(300, L, c(-1.2, -.4, .5, 1.3)), make(380, L, c(-1.2, -.4, .5, 1.3), c(.4, -.2), c(1.2, .9))),
  shifted = bind(make(350, L, c(-1, 0, 1)), make(320, L2, c(-1, 0, 1), c(.3, 0), c(1, 1.1), .7)),
  three = bind(make(260, L, c(-.7, .6)), make(240, L, c(-.7, .6), c(.3, .3)), make(300, L, c(-.7, .6), c(-.3, 0), c(.8, 1.2))),
  yesno = bind(make(500, L, .2, apart = 1), make(550, L, .2, c(.5, .2), c(1.1, 1), apart = 1)))
items <- list(A = paste0("a", 1:4), B = paste0("b", 1:4)); all <- unlist(items)
syntax <- function(G, K, eq) {
  v <- function(f) paste0("c(", paste(sapply(seq_len(G), f), collapse = ","), ")*"); s <- character()
  for (k in names(items)) s <- c(s, paste0(k, " =~ ", paste(sapply(seq_along(items[[k]]), function(i) { x <- items[[k]][i]; paste0(if (i == 1) v(function(g) 1) else v(function(g) if ("loadings" %in% eq) paste0("l_", x) else paste0("l_", x, "_", g)), x) }), collapse = " + ")))
  s <- c(s, paste0("A ~~ ", v(function(g) "NA"), "A"), paste0("B ~~ ", v(function(g) "NA"), "B"), paste0("A ~~ ", v(function(g) "NA"), "B"))
  th <- "thresholds" %in% eq; int <- "intercepts" %in% eq
  for (x in all) { s <- c(s, paste0(x, " | ", paste(sapply(seq_len(K), function(t) paste0(v(function(g) if (th) paste0("t_", x, "_", t) else paste0("t_", x, "_", t, "_", g)), "t", t)), collapse = " + ")))
    s <- c(s, paste0(x, " ~ ", v(function(g) if (g == 1 || !th || int) 0 else "NA"), "1"))
    if ("residuals" %in% eq) s <- c(s, paste0(x, " ~~ ", v(function(g) if (g == 1 || "same" %in% eq) 1 else "NA"), x)) else s <- c(s, paste0(x, " ~*~ ", v(function(g) if (g == 1 || !th) 1 else "NA"), x)) }
  for (k in names(items)) s <- c(s, paste0(k, " ~ ", v(function(g) if (g == 1 || !int) 0 else "NA"), "1"))
  paste(s, collapse = "\n")
}
num <- function(x) signif(unname(as.numeric(x)), 11)
keep <- c("npar", "chisq", "df", "chisq.scaled", "pvalue.scaled", "chisq.scaling.factor", "cfi.scaled", "tli.scaled", "rmsea.scaled", "rmsea.ci.lower.scaled", "rmsea.ci.upper.scaled", "baseline.chisq", "baseline.chisq.scaled", "srmr")
run <- function(nm) {
  d <- data[[nm]]; G <- length(unique(d$g)); K <- max(d$a1) - 1; d$g <- factor(d$g, unique(d$g))
  steps <- if (K == 1) list(configural = character(), scalar = c("thresholds", "loadings", "intercepts")) else list(configural = character(), thresholds = "thresholds", metric = c("thresholds", "loadings"), scalar = c("thresholds", "loadings", "intercepts"))
  # A yes/no item carries nothing about its scale in the other groups when loadings and threshold are equal, except through its correlations
  fit <- lapply(steps, function(e) lavaan(syntax(G, K, e), d, group = "g", ordered = all, estimator = "WLSMV", parameterization = "delta", observed.information = "h1"))
  strict <- lavaan(syntax(G, K, c("thresholds", "loadings", "intercepts", "residuals", "same")), d, group = "g", ordered = all, estimator = "WLSMV", parameterization = "theta", observed.information = "h1"); fit$strict <- strict
  out <- list()
  for (i in seq_along(fit)) { f <- fit[[i]]; fm <- fitMeasures(f); e <- parameterEstimates(f, remove.nonfree = FALSE); m <- e[e$op == "~1" & e$lhs %in% names(items), ]
    o <- list(level = names(fit)[i], fit = as.list(signif(unclass(fm)[keep], 11)), means = data.frame(lhs = m$lhs, group = m$group, est = num(m$est), se = num(m$se)), load = { l <- e[e$op == "=~", ]; data.frame(lhs = l$lhs, rhs = l$rhs, group = l$group, est = num(l$est), se = num(l$se)) })
    if (i > 1) { t <- tryCatch(lavTestLRT(fit[[i - 1]], f, method = "satorra.2000"), error = function(e) { cat(nm, names(fit)[i], conditionMessage(e), "\n"); NULL }); if (!is.null(t)) o$diff <- list(chisq = num(t[2, "Chisq diff"]), df = num(t[2, "Df diff"]), p = num(t[2, "Pr(>Chisq)"])) }
    out[[i]] <- o }
  list(data = nm, steps = out)
}
res <- lapply(names(data), run)
# One group: nested models
one <- jsonlite::fromJSON("ordinal.json", simplifyDataFrame = FALSE)$data; d5 <- as.data.frame(one$five); dx <- as.data.frame(one$x); dm <- as.data.frame(one$mixed)
free <- "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3"
pairs <- list(list("five", free, paste0(free, "\nA ~~ 0*B")), list("five", free, "G =~ a1 + a2 + a3 + a4 + b1 + b2 + b3 + c1 + c2 + c3"), list("five", free, "A =~ a1 + k*a2 + k*a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3"),
  list("mixed", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2\nC ~ A + B\nB ~ A", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2\nC ~ B\nB ~ A"),
  list("x", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nA ~ age + sex\nB ~ A + age + sex", "A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nA ~ age + sex\nB ~ A + 0*age + 0*sex"))
nest <- lapply(pairs, function(q) { d <- switch(q[[1]], five = d5, x = dx, mixed = dm); ord <- names(d)[sapply(d, function(v) length(unique(v)) < 10)]; f <- lapply(q[2:3], function(m) { o <- intersect(setdiff(lavNames(m, "ov"), c("age", "sex")), ord); sem(m, d, ordered = o, estimator = "WLSMV", auto.cov.y = FALSE, observed.information = "h1") })
  t <- lavTestLRT(f[[1]], f[[2]], method = "satorra.2000"); list(data = q[[1]], models = I(unlist(q[2:3])), chisq = num(t[2, "Chisq diff"]), df = num(t[2, "Df diff"]), p = num(t[2, "Pr(>Chisq)"])) })
writeLines(toJSON(list(lavaan = as.character(packageVersion("lavaan")), data = lapply(data, as.list), groups = res, nested = nest), auto_unbox = TRUE, digits = NA, null = "null", na = "null"), "ordinal_groups.json")
for (r in res) for (s in r$steps) cat(r$data, s$level, "df", s$fit$df, "X", s$fit$chisq, "Xs", s$fit$chisq.scaled, "cfi", s$fit$cfi.scaled, "npar", s$fit$npar, "| diff", unlist(s$diff), "\n")
for (r in nest) cat(r$data, r$chisq, r$df, r$p, "\n")
