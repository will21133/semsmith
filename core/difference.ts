// χ² difference of two nested models fitted by WLSMV to the same data (Satorra 2000), scaled and shifted like the test of
// a single model. The adjusted χ² of the two must not be subtracted. Checked against lavaan's lavTestLRT().
import { inverse, mat, type Mat } from './linalg.ts';

export const adjust = (X: number, df: number, t: { t1: number; t2: number }) => { const a = Math.sqrt(df / t.t2); const shift = df - a * t.t1; return { v: a * X + shift, factor: 1 / a, shift }; };

/** What the freer model has to know: derivatives D of the moments, weights w, B = D'WΓWD, and its uncorrected χ² */
export interface Freer { D: Mat; w: Float64Array; B: Mat; chisq: number }

/** D'WΓWD from the influence of every row on every moment (n × moments) */
export function kernel(D: Mat, w: Float64Array, Z: Float64Array, n: number): Mat {
  const [M, q] = [D.r, D.c];
  const B = mat(q, q);
  const LW = new Float64Array(M * q);
  for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) LW[r * q + a] = D.a[r * q + a] * w[r];
  const f = new Float64Array(q);
  for (let i = 0; i < n; i++) {
    f.fill(0);
    for (let r = 0; r < M; r++) { const z = Z[i * M + r]; if (z) for (let a = 0; a < q; a++) f[a] += z * LW[r * q + a]; }
    for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) B.a[a * q + b] += f[a] * f[b] * n;
  }
  return B;
}

export function differenceTest(free: Freer, tight: { D: Mat; chisq: number }): { chisq: number; df: number } | null {
  const [D1, D0] = [free.D, tight.D];
  const [M, q, k] = [D1.r, D1.c, D0.c];
  const df = q - k;
  if (df <= 0 || D0.r !== M) return null;
  // Where the tighter model lies within the freer one: its directions in the freer model's parameters
  const G = mat(q, q);
  const P = mat(q, q);
  const X = mat(q, k);
  for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) {
    const v = D1.a[r * q + a];
    if (!v) continue;
    for (let b = 0; b < q; b++) if (D1.a[r * q + b]) { const u = v * D1.a[r * q + b]; G.a[a * q + b] += u; P.a[a * q + b] += u * free.w[r]; }
    for (let b = 0; b < k; b++) X.a[a * k + b] += v * D0.a[r * k + b];
  }
  const Gi = inverse(G);
  const Pi = inverse(P);
  if (!Gi || !Pi) return null;
  const H = mat(q, k);
  for (let a = 0; a < q; a++) for (let b = 0; b < k; b++) { let v = 0; for (let c = 0; c < q; c++) v += Gi.a[a * q + c] * X.a[c * k + b]; H.a[a * k + b] = v; }
  // P⁻¹A'(AP⁻¹A')⁻¹AP⁻¹ with A the complement of H equals P⁻¹ − H(H'PH)⁻¹H'
  const PH = mat(q, k);
  for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) { const v = P.a[a * q + b]; if (v) for (let c = 0; c < k; c++) PH.a[a * k + c] += v * H.a[b * k + c]; }
  const HPH = mat(k, k);
  for (let a = 0; a < q; a++) for (let c = 0; c < k; c++) { const v = H.a[a * k + c]; if (v) for (let d = 0; d < k; d++) HPH.a[c * k + d] += v * PH.a[a * k + d]; }
  const Hi = k ? inverse(HPH) : HPH;
  if (!Hi) return null;
  const HHi = mat(q, k);
  for (let a = 0; a < q; a++) for (let c = 0; c < k; c++) { const v = H.a[a * k + c]; if (v) for (let d = 0; d < k; d++) HHi.a[a * k + d] += v * Hi.a[c * k + d]; }
  // The traces of UΓ are those of Q B, a small matrix
  const R = mat(q, q);
  for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) {
    let v = Pi.a[a * q + b];
    for (let c = 0; c < k; c++) v -= HHi.a[a * k + c] * H.a[b * k + c];
    if (v) for (let c = 0; c < q; c++) R.a[a * q + c] += v * free.B.a[b * q + c];
  }
  let t1 = 0;
  let t2 = 0;
  for (let a = 0; a < q; a++) { t1 += R.a[a * q + a]; for (let b = 0; b < q; b++) t2 += R.a[a * q + b] * R.a[b * q + a]; }
  return t2 > 0 ? { chisq: Math.max(0, adjust(tight.chisq - free.chisq, df, { t1, t2 }).v), df } : null;
}
