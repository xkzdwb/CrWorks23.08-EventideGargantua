/**
 * EVENTIDE — Schwarzschild null-geodesic renderer.
 * Units: G = c = 1, Schwarzschild radius r_s = 1, mass M = 1/2.
 *
 * Photons are traced backwards from the camera with RK4 in Cartesian form,
 * using the exact Schwarzschild null-geodesic acceleration
 *     a = -3 M h² r / r⁵,   h = |r × v|.
 * The accretion disk is an infinitesimally thin, turbulent surface; a ray
 * gains emission when it crosses the y = 0 plane. This is the standard
 * optically thick thin-disk approximation and avoids the fake "fog" of a
 * volumetric torus.
 */

export const fullscreenVertex = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const blackHoleFragment = /* glsl */ `
precision highp float;

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uCamPos;
uniform mat3  uCamBasis;
uniform float uTanHalfFov;
uniform sampler2D uStarMap;

varying vec2 vUv;

#define PI 3.141592653589793
const float RS          = 1.0;
const float M           = 0.5;
const float DISK_INNER  = 3.0;
const float DISK_OUTER  = 8.5;
const float R_ESCAPE    = 48.0;
const int   MAX_STEPS   = 320;

/* ---------- deterministic value noise ---------------------------------- */

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = r * p;
    a *= 0.5;
  }
  return v;
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

/* Many open, strongly pitched spiral filaments. The large radial gradient
   keeps each level-set line from closing into a concentric ring, which is
   what produced moire at the rim in the earlier version. */
float spiralField(vec2 q, float rho, out float lineHue) {
  float broad = fbm(q * 0.48 + vec2(4.1, 8.7));
  float spin = atan(q.y, q.x) * 30.0 + rho * 3.0 + uTime * 0.34;
  float warp = (broad - 0.5) * 0.90
             + (fbm(q * 1.45 - vec2(2.3, 1.7)) - 0.5) * 0.24
             + (fbm(q * 3.30 + vec2(7.4, 4.8)) - 0.5) * 0.10;
  float phase = spin + warp;
  float jitter = hash11(floor(phase) * 0.77 + 1.3) - 0.5;
  float f = abs(fract(phase + jitter * 0.34) - 0.5);
  float aa = max(fwidth(phase), 0.010);
  float id = floor(phase + jitter * 0.34);
  lineHue = hash11(id * 1.17 + 3.0);

  float thickness = 0.66 + 1.05 * hash11(id * 2.11 + 7.0);
  float core = 1.0 - smoothstep(0.0, aa * 1.0 * thickness, f);
  float halo = exp(-f / (aa * 2.3 + 0.035));
  float bright = 0.44 + 0.70 * hash11(id * 1.37 + 4.0);
  float arc = phase + id * 0.41;
  float broken = 0.42 + 0.58 * smoothstep(0.12, 0.88,
                   fbm(q * 2.2 + vec2(id * 0.73, 1.3)));
  float dash = smoothstep(0.18, 0.82,
                 fbm(vec2(arc * 0.105, rho * 0.72) + vec2(6.3, 1.2)));
  float pulse = 0.70 + 0.30 * sin(arc * 0.23 + hash11(id) * 6.2831);
  return (core * 1.75 + halo * 0.60) * bright * broken * mix(0.46, 1.0, dash) * pulse;
}

/* ---------- blackbody colour (Tanner Helland approximation) ------------ */

vec3 blackbody(float T) {
  T = clamp(T, 1200.0, 30000.0);
  float t = T / 100.0;
  float r, g, b;

  if (t <= 66.0) {
    r = 1.0;
    g = 0.3900815788 * log(t) - 0.6318414438;
    b = t <= 19.0 ? 0.0 : 0.5432067891 * log(t - 10.0) - 1.1962540891;
  } else {
    r = 1.2929361861 * pow(t - 60.0, -0.1332047592);
    g = 1.1298908604 * pow(t - 60.0, -0.0755148492);
    b = 1.0;
  }

  return pow(clamp(vec3(r, g, b), 0.0, 1.0), vec3(2.2));
}

/* ---------- gravitational acceleration for a null geodesic ------------- */
/* Binet form:  d²u/dφ² + u = 3 M u²,  u = 1/r                   */
/* Equivalent Cartesian force: a = -3 M h² r_vec / r⁵.              */

vec3 geodesicAccel(vec3 p, float h2) {
  float r2 = max(dot(p, p), 1.0e-6);
  float r  = sqrt(r2);
  return (-3.0 * M * h2 / (r2 * r2 * r)) * p;
}

/* ---------- background sky --------------------------------------------- */

vec3 sampleSky(vec3 dir) {
  float u = atan(dir.z, dir.x) * 0.15915494309 + 0.5;
  float v = asin(clamp(dir.y, -1.0, 1.0)) * 0.31830988618 + 0.5;
  return texture2D(uStarMap, vec2(u, v)).rgb;
}

/* ---------- thin, turbulent accretion disk ---------------------------- */

void diskSample(vec3 p, vec3 rayDir, out vec3 emission, out float opacity) {
  emission = vec3(0.0);
  opacity  = 0.0;

  float rho = length(p.xz);
  if (rho < DISK_INNER || rho > DISK_OUTER) return;

  float edgeIn  = smoothstep(DISK_INNER, DISK_INNER + 0.16, rho);
  float edgeOut = 1.0 - smoothstep(DISK_OUTER * 0.56, DISK_OUTER, rho);

  /* A rotating shear coordinate gives seamless spiral turbulence. */
  float ang = uTime * 0.11 + 0.85 * log(max(rho, 1.0));
  mat2  rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
  vec2  q   = rot * p.xz;

  float n1 = fbm(q * 0.42 + vec2(9.7, 2.1));
  float n2 = fbm(q * 1.65 - vec2(4.2, 7.8));
  float n3 = fbm(q * 5.20 + vec2(2.6, 12.4));
  float n4 = fbm(q * 12.5 + vec2(7.1, 3.9));

  /* The disk is built from a very dense set of co-rotating lines, with a
     slower sheared cloud underneath so the filaments never read as a
     regular contour pattern. */
  float lineHue;
  float lines = spiralField(p.xz, rho, lineHue);
  float cloud = 0.88 + 0.12 * n1;
  float diskTexture = (0.14 + 1.55 * lines) * cloud;
  float dust = fbm(q * 1.35 + vec2(3.0, 1.0));
  diskTexture *= mix(0.92, 1.06, dust);
  float azimuth = 0.82 + 0.18 * sin(atan(p.z, p.x) * 3.0 + n1 * 9.0 + uTime * 0.35);

  opacity = edgeIn * edgeOut
          * (0.28 + 0.82 * n1)
          * (0.55 + 0.45 * n2)
          * (0.65 + 0.35 * diskTexture)
          * 2.8;
  opacity = min(opacity, 1.0);

  float T = 7200.0 * pow(DISK_INNER / rho, 0.72) * mix(0.94, 1.06, lineHue);

  float speed = min(0.62, sqrt(M / max(rho - RS, 0.4)));
  vec3  vdir  = normalize(cross(p, vec3(0.0, 1.0, 0.0)));
  vec3  nObs  = normalize(-rayDir);
  float gamma = inversesqrt(max(1.0 - speed * speed, 0.05));

  /* Doppler + gravitational redshift for a static distant observer. */
  float doppler = sqrt(max(1.0 - RS / rho, 0.10))
                / (gamma * (1.0 - speed * dot(vdir, nObs)));
  doppler = clamp(doppler, 0.38, 2.35);

  float radial = pow(DISK_INNER / rho, 0.95);
  float inner  = exp(-(rho - DISK_INNER) * 0.24);
  float intensity = (radial * 2.8 + inner * 1.2) * diskTexture * azimuth;

  vec3 lineTint = mix(vec3(1.0, 0.96, 0.90), vec3(1.0, 0.99, 0.96), lineHue);
  emission = blackbody(T * doppler) * lineTint * intensity * pow(doppler, 1.8) * 1.22;
}

/* ---------- main ------------------------------------------------------- */

void main() {
  vec2 uv = (2.0 * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 dir = normalize(uCamBasis * vec3(uv * uTanHalfFov, -1.0));

  vec3 pos = uCamPos;
  vec3 vel = dir;

  vec3  hVec = cross(pos, vel);
  float h2   = dot(hVec, hVec);

  vec3  color = vec3(0.0);
  float transmittance = 1.0;
  bool  escaped = false;

  for (int i = 0; i < MAX_STEPS; i++) {
    float r = length(pos);

    if (r < RS) break;
    if (r > R_ESCAPE && dot(pos, vel) > 0.0) {
      escaped = true;
      break;
    }
    if (transmittance < 0.008) break;

    float dt = clamp(0.06 + 0.022 * (r - 3.0), 0.045, 0.55);
    if (r < 5.0) dt = min(dt, 0.050);
    if (r < 3.5) dt = min(dt, 0.035);

    /* RK4 on (position, velocity). */
    vec3 k1p = vel;
    vec3 k1v = geodesicAccel(pos, h2);

    vec3 k2p = vel + 0.5 * dt * k1v;
    vec3 k2v = geodesicAccel(pos + 0.5 * dt * k1p, h2);

    vec3 k3p = vel + 0.5 * dt * k2v;
    vec3 k3v = geodesicAccel(pos + 0.5 * dt * k2p, h2);

    vec3 k4p = vel + dt * k3v;
    vec3 k4v = geodesicAccel(pos + dt * k3p, h2);

    vec3 nextPos = pos + (dt / 6.0) * (k1p + 2.0 * k2p + 2.0 * k3p + k4p);
    vec3 nextVel = vel + (dt / 6.0) * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);

    /* Exact plane crossing: one emission sample for the thin disk. */
    if (pos.y * nextPos.y < 0.0) {
      float t = pos.y / (pos.y - nextPos.y);
      vec3  hit = mix(pos, nextPos, t);
      vec3  hitDir = normalize(mix(vel, nextVel, t));
      vec3  em;
      float op;
      diskSample(hit, hitDir, em, op);
      if (op > 0.004) {
        float tau = clamp(op * 0.85 / max(abs(hitDir.y), 0.045), 0.0, 5.0);
        color += transmittance * em;
        transmittance *= exp(-tau);
      }
    }

    pos = nextPos;
    vel = nextVel;
  }

  if (escaped) {
    color += transmittance * sampleSky(normalize(vel));
  }

  color = min(color, vec3(24.0));
  gl_FragColor = vec4(color, 1.0);
}
`;

export const finishFragment = /* glsl */ `
precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = vUv;
  vec2 p  = uv - 0.5;
  float r2 = dot(p, p);

  float ca = 0.0011 * r2;
  vec3 c;
  c.r = texture2D(tDiffuse, uv + p * ca).r;
  c.g = texture2D(tDiffuse, uv).g;
  c.b = texture2D(tDiffuse, uv - p * ca).b;

  float vig = 1.0 - smoothstep(0.35, 1.0, length(p) * 1.12);
  c *= mix(0.60, 1.0, vig);

  float grain = hash12(gl_FragCoord.xy + fract(uTime) * 137.0) - 0.5;
  c += grain * 0.010;

  gl_FragColor = vec4(max(c, 0.0), 1.0);
}
`;
