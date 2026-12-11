// The meeting recorder's frame clock. A worker's timer keeps its pace while the page is in a
// background tab, where the page's own timers slow to once a second. It is sent the interval in ms.
let timer: ReturnType<typeof setInterval> | undefined;

self.onmessage = (event: MessageEvent<number>) => {
  if (timer !== undefined) clearInterval(timer);
  timer = setInterval(() => self.postMessage(0), event.data);
};
