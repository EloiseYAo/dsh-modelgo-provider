// Preload for `npm run test:clock`: this process's clock starts at FAKE_NOW (an
// ISO time) and runs on from there. The client's vm context gets the same clock.
import vm from 'node:vm';

const target = Date.parse(process.env.FAKE_NOW ?? '');
if (Number.isNaN(target)) throw new Error(`FAKE_NOW is not a time: ${process.env.FAKE_NOW}`);
const RealDate = Date;
const offset = target - RealDate.now();
class FakeDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FakeDate;
// When this process started, on the same clock: the plugin compares it with the time an update began.
Object.defineProperty(performance, 'timeOrigin', { value: performance.timeOrigin + offset, configurable: true });
const run = vm.runInNewContext;
vm.runInNewContext = (code, context = {}, ...rest) => run(code, 'Date' in context ? context : Object.assign(context, { Date: FakeDate }), ...rest);
