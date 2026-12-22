import * as THREE from 'three';

/**
 * The soap film of the Clear look: a ShaderMaterial whose colours are written as they are shown (no
 * lights, no tone mapping). Clear in the middle and brighter toward the rim, with bands of colour that
 * flow with the surface, two window reflections, and a fine line where the film turns away.
 * An inner layer shows only that line, so nested layers read as rings.
 */
export interface ClearFilm extends THREE.ShaderMaterial {
  userData: {
    fade: { value: number };
    /** 1: the whole film; 0: only its line (a layer inside another). */
    full: { value: number };
    /** A pop: where the hole opens (world space), and how far it has grown (world units; 0 is none). */
    holeAt: { value: THREE.Vector3 };
    hole: { value: number };
  };
}

/** Where the colour bands are, shared by every film: it moves with time and with the pull. */
export const filmPhase = { value: 0.2 };

const VERTEX = `
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vW = world.xyz; vV = -view.xyz; vN = normalMatrix * normal;
  gl_Position = projectionMatrix * view;
}`;

const FRAGMENT = `
varying vec3 vN; varying vec3 vV; varying vec3 vW;
uniform float uFade, uFull, uPhase, uHole;
uniform vec3 uHoleAt;
vec3 pal(float t) {
  t = fract(t) * 5.0;
  vec3 a = vec3(.97,.62,.82), b = vec3(1.,.87,.56), c = vec3(.6,.94,.78), d = vec3(.47,.8,.97), e = vec3(.68,.6,.96);
  float f = smoothstep(0., 1., fract(t));
  return t < 1. ? mix(a,b,f) : t < 2. ? mix(b,c,f) : t < 3. ? mix(c,d,f) : t < 4. ? mix(d,e,f) : mix(e,a,f);
}
void main() {
  vec3 n = normalize(vN), v = normalize(vV);
  float z = clamp(dot(n, v), 0., 1.), rim = 1. - z;
  // where on the ball this is, as if it were flat: 0 in the middle, 1 at the edge, y down
  vec3 side = normalize(cross(vec3(0., 1., 0.), v)), up = cross(v, side);
  vec2 u = vec2(dot(n, side), -dot(n, up));
  float l = length(u), an = atan(u.y, u.x);
  vec2 m = u + .22 * vec2(sin(u.y * 3.1 + uPhase * 2.3), cos(u.x * 2.7 - uPhase * 1.9));
  float s = sin(m.x * 2.6 + sin(m.y * 3.4 + uPhase * 2.)) * .5 + sin(m.y * 4.2 - m.x * 1.7 + uPhase) * .35;
  float th = .3 + u.y * .62 + u.x * .16 + s * .42 + rim * .8 + uPhase;
  vec3 k = mix(pal(th), pal(th * 1.9 + .2), .28);
  float a = .26 + .72 * smoothstep(0., .75, rim);
  float edge = smoothstep(.24, .1, z);
  k = mix(k, vec3(.36,.38,.62), edge * .55); a = max(a, edge * .75);
  // the window it reflects, upper left, and its echo, lower right
  float w1 = smoothstep(.68,.71,l) * smoothstep(.87,.84,l) * (smoothstep(.5,.46,abs(an + 2.13)) + smoothstep(.14,.1,abs(an + 1.51)));
  float w2 = smoothstep(.76,.79,l) * smoothstep(.89,.86,l) * smoothstep(.3,.26,abs(an - .62)) * .65;
  float win = max(clamp(w1, 0., 1.) * .94, w2);
  k = mix(k, vec3(1.), win); a = max(a, win);
  // a layer inside: its line alone
  float line = smoothstep(.2, .1, z);
  k = mix(vec3(.42,.42,.68), k, uFull); a = mix(line * .5, a, uFull);
  if (uHole > 0.) {
    float d = distance(vW, uHoleAt) - uHole;
    if (d < 0.) discard;
    float lip = smoothstep(.045, .012, d) * uFull;
    k = mix(k, vec3(.25,.27,.5), lip); a = max(a, lip * .9);
  }
  gl_FragColor = vec4(k, a * uFade);
}`;

export function clearFilm(): ClearFilm {
  const fade = { value: 1 }, full = { value: 1 }, holeAt = { value: new THREE.Vector3() }, hole = { value: 0 };
  const m = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uFade: fade, uFull: full, uHoleAt: holeAt, uHole: hole, uPhase: filmPhase }
  }) as unknown as ClearFilm;
  m.userData = { fade, full, holeAt, hole };
  return m;
}

/**
 * A still picture of a bubble, drawn with the same film, for the round buttons on the page:
 * a PNG address, or null when the picture can't be read back.
 */
export function bubblePicture(renderer: THREE.WebGLRenderer, size = 320): string | null {
  const target = new THREE.WebGLRenderTarget(size, size, { samples: 4 });
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1.01, 1.01, 1.01, -1.01, 0.1, 10);
  const film = clearFilm(), ball = new THREE.SphereGeometry(1, 96, 64);
  scene.add(new THREE.Mesh(ball, film));
  cam.position.z = 5; cam.updateMatrixWorld();
  const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const pixels = new Uint8Array(size * size * 4);
  try {
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
  } finally {
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    target.dispose(); ball.dispose(); film.dispose();
  }
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // rows come bottom up, and colours already multiplied by their alpha
    const i = ((size - 1 - y) * size + x) * 4, o = (y * size + x) * 4, a = pixels[i + 3];
    for (let j = 0; j < 3; j++) img.data[o + j] = a ? Math.min(255, pixels[i + j] * 255 / a) : 0;
    img.data[o + 3] = a;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
