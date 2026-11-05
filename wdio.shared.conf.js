// Config shared by wdio.android.conf.js and wdio.ios.conf.js.
// Platform-specific files set `capabilities` and `services` and spread this in.
exports.config = {
  runner: 'local',
  specs: ['./e2e/specs/**/*.e2e.js'],
  maxInstances: 1,

  logLevel: 'info',
  bail: 0,
  waitforTimeout: 15000,
  connectionRetryTimeout: 120000,
  connectionRetryCount: 3,

  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: {
    ui: 'bdd',
    timeout: 120000,
  },
};
