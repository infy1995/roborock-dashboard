// Runs before every test file. jsdom has no canvas and reports an error when one
// is asked for, so there is no context; the tests of reading a picture replace
// this. Assigned rather than spied on, so that restoring mocks keeps it.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;
