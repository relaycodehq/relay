import { Edge, type Point } from "./edge";
import type { BreathMic } from "./frost/breath";
import { BLEED, type Scene, type Stage } from "./stage";

/** The composer's form hears this event as a message goes out. */
export const MESSAGE_SENT = "relay:message-sent";

const JUST_MS = 3000;
let lastSentAt = -Infinity;

/** A message went out moments ago, from this composer or another. */
export const wasJustSent = () => performance.now() - lastSentAt < JUST_MS;

/** Seconds between the 20 pictures a second it draws by itself. */
const STEP = 0.05;
/** How long what the user did plays smoothly, in ms. */
const SMOOTH_FOR = { typed: 700, pointed: 1500, sent: 3200 };
/** The least time between two smooth pictures: 60 a second, on any display. */
const FRAME_MS = 15;

/**
 * Runs a decoration on the composer's two canvases. It draws 20 times a
 * second, smoothly for a moment after the user does something, and not at all
 * while the window is unfocused or the composer is out of sight. With reduced
 * motion it's a still picture.
 */
export class ScenePlayer {
  private stage?: Stage;
  private mic?: BreathMic;
  private isVisible = false;
  private timer = 0;
  private frame = 0;
  private lastFrame = 0;
  private smoothUntil = 0;

  private readonly around: HTMLElement | null;

  private readonly reducedMotion = matchMedia(
    "(prefers-reduced-motion: reduce)",
  );

  private readonly size = new ResizeObserver(() => this.measure());

  private readonly buttons = new MutationObserver(() => {
    this.findButtons();
    this.paint(0);
  });

  private readonly view = new IntersectionObserver((entries) => {
    this.isVisible = !!entries.at(-1)?.isIntersecting;
    this.play();
  });

  constructor(
    private readonly scene: Scene,
    private readonly dark: boolean,
    private readonly form: HTMLElement,
    private readonly under: HTMLCanvasElement,
    private readonly over: HTMLCanvasElement,
  ) {
    this.around = form.parentElement;
    this.size.observe(form);
    this.view.observe(form);
    const tools = form.querySelector(".composer-tools");
    if (tools) this.buttons.observe(tools, { childList: true, subtree: true });
    form.addEventListener(MESSAGE_SENT, this.sent);
    // The snow's top lies outside the form.
    this.around?.addEventListener("pointermove", this.pointed);
    window.addEventListener("focus", this.play);
    window.addEventListener("blur", this.play);
    document.addEventListener("visibilitychange", this.play);
    this.reducedMotion.addEventListener("change", this.play);
  }

  stop() {
    this.scene.stop?.();
    clearInterval(this.timer);
    cancelAnimationFrame(this.frame);
    this.size.disconnect();
    this.view.disconnect();
    this.buttons.disconnect();
    this.form.removeEventListener(MESSAGE_SENT, this.sent);
    this.around?.removeEventListener("pointermove", this.pointed);
    window.removeEventListener("focus", this.play);
    window.removeEventListener("blur", this.play);
    document.removeEventListener("visibilitychange", this.play);
    this.reducedMotion.removeEventListener("change", this.play);
  }

  /** Hears breath on `mic`, until it's undefined again. */
  listen(mic: BreathMic | undefined) {
    this.mic = mic;
    if (!mic && this.stage) this.scene.breathed?.(this.stage, 0, 0);
  }

  begin() {
    if (!this.reducedMotion.matches) this.scene.begun?.();
  }

  typed() {
    if (!this.stage || !this.scene.typed || this.reducedMotion.matches) return;
    this.scene.typed(this.stage);
    this.playSmoothly(SMOOTH_FOR.typed);
  }

  private readonly pointed = (event: PointerEvent) => {
    if (!this.stage || !this.scene.pointed || this.reducedMotion.matches)
      return;
    const at = this.inForm({ x: event.clientX, y: event.clientY });
    const isDisturbed = this.scene.pointed(this.stage, at);
    if (isDisturbed) this.playSmoothly(SMOOTH_FOR.pointed);
  };

  private readonly sent = () => {
    lastSentAt = performance.now();
    if (!this.stage || this.reducedMotion.matches) return;
    this.scene.sent(this.stage);
    this.playSmoothly(SMOOTH_FOR.sent);
  };

  private readonly play = () => {
    clearInterval(this.timer);
    const holdsStill =
      this.reducedMotion.matches || !this.isVisible || !document.hasFocus();
    if (holdsStill) return;
    this.timer = window.setInterval(() => {
      if (this.frame) return;
      this.hear(STEP);
      if (!this.scene.isAtRest) this.paint(STEP);
    }, STEP * 1000);
  };

  private playSmoothly(ms: number) {
    this.smoothUntil = Math.max(this.smoothUntil, performance.now() + ms);
    if (this.frame) return;
    this.lastFrame = performance.now();
    this.frame = requestAnimationFrame(this.nextFrame);
  }

  private readonly nextFrame = (now: number) => {
    const passed = now - this.lastFrame;
    if (passed >= FRAME_MS) {
      this.lastFrame = now;
      const dt = Math.min(STEP, passed / 1000);
      this.hear(dt);
      this.paint(dt);
    }
    this.frame =
      now < this.smoothUntil ? requestAnimationFrame(this.nextFrame) : 0;
  };

  private hear(dt: number) {
    if (!this.mic || !this.stage) return;
    this.scene.breathed?.(this.stage, this.mic.read(dt), dt);
  }

  private paint(dt: number) {
    const { stage } = this;
    if (!stage) return;
    const { w, h } = stage;
    stage.time += dt;
    stage.under.clearRect(0, 0, w, h);
    stage.over.clearRect(-BLEED, -BLEED, w + BLEED * 2, h + BLEED * 2);
    this.scene.draw(stage, dt);
  }

  private measure() {
    const { offsetWidth: w, offsetHeight: h } = this.form;
    if (!w || !h) return;
    const isFirst = !this.stage;
    const tools = this.form.querySelector(".composer-tools");
    this.stage = {
      time: 0,
      mic: { x: w - 65, y: h - 28 },
      ...this.stage,
      w,
      h,
      dark: this.dark,
      under: fit(this.under, w, h, 0),
      over: fit(this.over, w, h, BLEED),
      edge: new Edge(w, h),
      floor: tools ? this.inForm(tools.getBoundingClientRect()).y : h - 48,
    };
    this.findButtons();
    if (isFirst) this.warmUp();
    this.paint(0);
  }

  private warmUp() {
    const { warmUp, stillAfter } = this.scene;
    const seconds = this.reducedMotion.matches
      ? (stillAfter ?? warmUp)
      : warmUp;
    for (let t = 0; t < seconds; t += STEP) this.paint(STEP);
  }

  private findButtons() {
    if (!this.stage) return;
    this.stage.send = this.middleOf(".send-message");
    this.stage.mic = this.middleOf(".dictation-mic") ?? this.stage.mic;
  }

  private middleOf(button: string) {
    const box = this.form.querySelector(button)?.getBoundingClientRect();
    if (!box) return undefined;
    const { x, y } = this.inForm(box);
    return { x: x + box.width / 2, y: y + box.height / 2, r: box.height / 2 };
  }

  private inForm({ x, y }: Point): Point {
    const box = this.form.getBoundingClientRect();
    return { x: x - box.x, y: y - box.y };
  }
}

/** Sizes `canvas` for the display, with (0, 0) at the composer's top left. */
function fit(canvas: HTMLCanvasElement, w: number, h: number, bleed: number) {
  const ratio = devicePixelRatio;
  canvas.width = Math.round((w + bleed * 2) * ratio);
  canvas.height = Math.round((h + bleed * 2) * ratio);
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ratio, 0, 0, ratio, bleed * ratio, bleed * ratio);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  return ctx;
}
