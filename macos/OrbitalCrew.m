// Orbital Crew for macOS (optional): a native window around the local page (WKWebView).
// Starts the bundled Python package (Contents/Resources/python) on 127.0.0.1:4747 and stops it on quit;
// if a server is already answering on that port (started from the command line), it is reused.
// Arguments: --mode live|replay|demo (default live); --film (filming mode); --full-screen; --size WxH;
// --screen vertical (opens full screen on a portrait screen: the page then uses the portrait plate).
// URL orbital-crew://live (or replay, demo): opens the app, or brings it to the front in that mode;
// orbital-crew://live?screen=vertical also moves it full screen to the portrait screen.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static const int PORT = 4747;

@interface AppDelegate : NSObject <NSApplicationDelegate, WKScriptMessageHandler>
@property (strong) NSWindow *window;
@property BOOL fullAtStart;
@property NSSize startSize;
@property (strong) WKWebView *web;
@property (strong) NSTask *server;
@property (copy) NSString *mode;
@property BOOL loaded;
@property BOOL vertical;
@end

// the portrait screen (taller than wide), if any
static NSScreen *verticalScreen(void) {
  for (NSScreen *e in NSScreen.screens) if (e.frame.size.height > e.frame.size.width) return e;
  return nil;
}

@implementation AppDelegate

- (BOOL)ping {
  NSURL *u = [NSURL URLWithString:[NSString stringWithFormat:@"http://127.0.0.1:%d/api/ping", PORT]];
  NSURLRequest *req = [NSURLRequest requestWithURL:u cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:0.5];
  __block BOOL ok = NO;
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  [[[NSURLSession sharedSession] dataTaskWithRequest:req completionHandler:^(NSData *d, NSURLResponse *r, NSError *e) {
    // our server only: another program on the same port is not reused
    ok = d && !e && [(NSHTTPURLResponse *)r statusCode] == 200 &&
         [[[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] containsString:@"\"app\":\"orbital-crew\""];
    dispatch_semaphore_signal(sem);
  }] resume];
  dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 1 * NSEC_PER_SEC));
  return ok;
}

- (void)applicationWillFinishLaunching:(NSNotification *)n {
  [[NSAppleEventManager sharedAppleEventManager] setEventHandler:self andSelector:@selector(openURL:reply:)
                                                   forEventClass:kInternetEventClass andEventID:kAEGetURL];
}

// orbital-crew://live: a single instance (LaunchServices wakes it up), brought to the front in the requested mode
- (void)openURL:(NSAppleEventDescriptor *)ev reply:(NSAppleEventDescriptor *)rep {
  NSURL *u = [NSURL URLWithString:[[ev paramDescriptorForKeyword:keyDirectObject] stringValue]];
  NSString *m = [@[ @"live", @"replay", @"demo" ] containsObject:u.host] ? u.host : @"live";
  self.mode = m;
  BOOL vert = [u.query containsString:@"screen=vertical"];
  if (!self.window) { if (vert) { self.vertical = YES; self.fullAtStart = YES; } }
  else {
    if (self.window.miniaturized) [self.window deminiaturize:nil];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    NSScreen *vs = vert ? verticalScreen() : nil;
    if (vs && !(self.window.styleMask & NSWindowStyleMaskFullScreen)) {
      [self.window setFrame:vs.visibleFrame display:YES];
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self.window toggleFullScreen:nil]; });
    }
  }
  if (!self.loaded) return;                  // page not loaded yet: it will start in this mode
  NSString *js = [NSString stringWithFormat:@"(function(m){if(typeof route!=='function')return'non';"
                  "if(location.hash.slice(1)!==m)location.hash='#'+m;else route();return'ok';})('%@')", m];
  [self.web evaluateJavaScript:js completionHandler:^(id res, NSError *e) {
    if (![res isEqual:@"ok"]) [self go:m];
  }];
}

- (void)applicationDidFinishLaunching:(NSNotification *)n {
  NSString *python = [[NSBundle mainBundle].resourcePath stringByAppendingPathComponent:@"python"];
  if (![self ping]) {
    self.server = [[NSTask alloc] init];
    self.server.launchPath = @"/usr/bin/env";
    NSMutableDictionary *env = [[[NSProcessInfo processInfo] environment] mutableCopy];
    env[@"PYTHONPATH"] = python;
    // a GUI app gets a minimal PATH: add the usual places of python3 (Homebrew, python.org, Xcode tools)
    env[@"PATH"] = [@"/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin:/usr/bin:/bin:" stringByAppendingString:env[@"PATH"] ?: @""];
    self.server.arguments = @[ @"python3", @"-m", @"orbital_crew", @"serve", @"--port", [@(PORT) stringValue], @"--parent", [@(getpid()) stringValue] ];
    self.server.standardOutput = [NSFileHandle fileHandleWithNullDevice];
    self.server.standardError = [NSFileHandle fileHandleWithNullDevice];   // the page explains a failed start
    env[@"PYTHONDONTWRITEBYTECODE"] = @"1";
    self.server.environment = env;
    @try { [self.server launch]; } @catch (NSException *e) { self.server = nil; }
  }

  NSRect frame = NSMakeRect(0, 0, self.startSize.width > 0 ? self.startSize.width : 1320, self.startSize.height > 0 ? self.startSize.height : 900);
  self.window = [[NSWindow alloc] initWithContentRect:frame
                                            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                              backing:NSBackingStoreBuffered defer:NO];
  self.window.title = @"Orbital Crew";
  self.window.minSize = NSMakeSize(640, 420);
  self.window.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;   // green button, ctrl-cmd-F
  self.window.backgroundColor = [NSColor colorWithSRGBRed:0x10 / 255.0 green:0x13 / 255.0 blue:0x1f / 255.0 alpha:1];
  WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
  [config.userContentController addScriptMessageHandler:self name:@"station"];   // the page asks for full screen (F key)
  self.web = [[WKWebView alloc] initWithFrame:frame configuration:config];
  [self.web setValue:@NO forKey:@"drawsBackground"];
  self.window.contentView = self.web;
  NSScreen *main = NSScreen.screens.firstObject;      // the main screen (the one with the menu bar), not the key one
  NSScreen *vs = self.vertical ? verticalScreen() : nil;
  if (vs) [self.window setFrame:vs.visibleFrame display:NO];   // --screen vertical: the whole height of the portrait screen
  else if (main) {
    NSRect v = main.visibleFrame, f = self.window.frame;
    [self.window setFrameOrigin:NSMakePoint(NSMidX(v) - f.size.width / 2, NSMidY(v) - f.size.height / 2)];
  } else [self.window center];
  [self.window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];
  [self buildMenu];
  if (self.fullAtStart) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self.window toggleFullScreen:nil]; });

  dispatch_async(dispatch_get_global_queue(0, 0), ^{
    BOOL up = NO;
    for (int i = 0; i < 40 && !(up = [self ping]); i++) usleep(150000);
    dispatch_async(dispatch_get_main_queue(), ^{
      if (up) [self go:self.mode];
      else [self.web loadHTMLString:[NSString stringWithFormat:@"<body style='background:#04060f;color:#dff8ff;font:15px -apple-system;padding:40px'>"
             "<h2>Orbital Crew could not start its local server.</h2><p>Check that <code>python3</code> (3.9 or newer) is installed, "
             "and that port %d is free. To see the error, run in a terminal:</p><pre>orbital-crew --port %d</pre></body>", PORT, PORT] baseURL:nil];
    });
  });
}

- (void)go:(NSString *)mode {
  self.loaded = YES;
  NSString *url = [NSString stringWithFormat:@"http://127.0.0.1:%d/?t=%.0f#%@", PORT, [NSDate date].timeIntervalSince1970 * 1000, mode];
  [self.web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:url]]];
}

- (void)live:(id)s { [self.web evaluateJavaScript:@"location.hash='#live'" completionHandler:nil]; }
- (void)replay:(id)s { [self.web evaluateJavaScript:@"location.hash='#replay'" completionHandler:nil]; }
- (void)demo:(id)s { [self.web evaluateJavaScript:@"location.hash='#demo'" completionHandler:nil]; }
- (void)reload:(id)s { [self.web reload]; }
- (void)fullScreen:(id)s { [self.window toggleFullScreen:nil]; }
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)msg {
  if ([msg.body isEqual:@"full-screen"]) [self.window toggleFullScreen:nil];
}

- (void)buildMenu {
  NSMenu *bar = [[NSMenu alloc] init];
  NSMenuItem *appItem = [[NSMenuItem alloc] init];
  NSMenu *appMenu = [[NSMenu alloc] init];
  [appMenu addItemWithTitle:@"Quit Orbital Crew" action:@selector(terminate:) keyEquivalent:@"q"];
  appItem.submenu = appMenu;
  [bar addItem:appItem];
  NSMenuItem *viewItem = [[NSMenuItem alloc] init];
  NSMenu *view = [[NSMenu alloc] initWithTitle:@"View"];
  [view addItemWithTitle:@"Live" action:@selector(live:) keyEquivalent:@"1"];
  [view addItemWithTitle:@"Replay" action:@selector(replay:) keyEquivalent:@"2"];
  [view addItemWithTitle:@"Demo" action:@selector(demo:) keyEquivalent:@"3"];
  [view addItem:[NSMenuItem separatorItem]];
  [view addItemWithTitle:@"Reload" action:@selector(reload:) keyEquivalent:@"r"];
  [view addItem:[NSMenuItem separatorItem]];
  NSMenuItem *fs = [view addItemWithTitle:@"Full Screen" action:@selector(fullScreen:) keyEquivalent:@"f"];
  fs.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
  NSMenuItem *fs2 = [view addItemWithTitle:@"Full Screen (cmd-shift-F)" action:@selector(fullScreen:) keyEquivalent:@"f"];
  fs2.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
  viewItem.submenu = view;
  [bar addItem:viewItem];
  NSApp.mainMenu = bar;
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }
- (void)applicationWillTerminate:(NSNotification *)n { if (self.server.isRunning) [self.server terminate]; }
@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSArray *args = [[NSProcessInfo processInfo] arguments];
    NSString *mode = @"live";
    NSUInteger m = [args indexOfObject:@"--mode"];
    if (m != NSNotFound && m + 1 < args.count && [@[ @"live", @"replay", @"demo" ] containsObject:args[m + 1]]) mode = args[m + 1];
    if ([args containsObject:@"--film"]) mode = [mode stringByAppendingString:@"&film"];   // filming mode
    NSApplication *app = [NSApplication sharedApplication];
    [app setActivationPolicy:NSApplicationActivationPolicyRegular];
    AppDelegate *d = [[AppDelegate alloc] init];
    d.mode = mode;
    d.fullAtStart = [args containsObject:@"--full-screen"];
    NSUInteger ec = [args indexOfObject:@"--screen"];
    if (ec != NSNotFound && ec + 1 < args.count && [args[ec + 1] isEqual:@"vertical"]) { d.vertical = YES; d.fullAtStart = YES; }
    NSUInteger ta = [args indexOfObject:@"--size"];                         // --size 900x600 (tests)
    if (ta != NSNotFound && ta + 1 < args.count) { NSArray *p = [args[ta + 1] componentsSeparatedByString:@"x"]; if (p.count == 2) d.startSize = NSMakeSize([p[0] doubleValue], [p[1] doubleValue]); }
    app.delegate = d;
    [app run];
  }
  return 0;
}
