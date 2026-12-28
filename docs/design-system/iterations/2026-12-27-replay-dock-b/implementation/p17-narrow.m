#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreVideo/CoreVideo.h>
#import <CoreMedia/CoreMedia.h>
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <mach/mach_time.h>
#import <unistd.h>
#include <string.h>

/*
 * A deliberately small companion to p6/monitor.m.  It keeps the old 22-column
 * record layout so readchain.py can compare this run with the wide capture.
 * Exactly one of the four old bands is populated.  The capture source is still
 * the named Chrome window, never the desktop.
 */
static double ratio;
static int windowX, windowY, originX, originY, region, cropW, cropH, ix = 0;
static SCStream *stream;
static const int bandStart[] = {332, 446, 588, 766};
static const int bandEnd[] = {344, 472, 601, 848};

static double now_ms(void) {
  return mach_absolute_time() * ratio;
}

@interface NarrowWatch : NSObject<SCStreamOutput, SCStreamDelegate>
@end

@implementation NarrowWatch
- (void)stream:(SCStream *)s didStopWithError:(NSError *)err {
  fprintf(stderr, "stopped %s\n", err.localizedDescription.UTF8String);
  exit(9);
}

- (void)stream:(SCStream *)s didOutputSampleBuffer:(CMSampleBufferRef)b
       ofType:(SCStreamOutputType)type {
  if (type != SCStreamOutputTypeScreen) return;
  NSArray *list = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(b, false);
  NSDictionary *d = list.firstObject;
  NSNumber *tt = d[SCStreamFrameInfoDisplayTime];
  int status = [d[SCStreamFrameInfoStatus] intValue];
  double tm = tt.unsignedLongLongValue * ratio;
  double received = now_ms();
  CVPixelBufferRef p = CMSampleBufferGetImageBuffer(b);
  if (!p || status != SCFrameStatusComplete || tm <= 0) return;

  CVPixelBufferLockBaseAddress(p, kCVPixelBufferLock_ReadOnly);
  size_t stride = CVPixelBufferGetBytesPerRow(p);
  size_t width = CVPixelBufferGetWidth(p), height = CVPixelBufferGetHeight(p);
  unsigned char *pixels = CVPixelBufferGetBaseAddress(p);
  if (!pixels || width < (size_t)cropW * 2 || height < (size_t)cropH * 2) {
    CVPixelBufferUnlockBaseAddress(p, kCVPixelBufferLock_ReadOnly);
    exit(8);
  }
  if (!ix++) fprintf(stderr, "narrow frame %zux%zu origin %d %d region %d t %.5f recv %.5f\n",
                    width, height, originX, originY, region, tm, received);

  int count = 0, maxRow = 0, minY = 10000, maxY = 0;
  long sumY = 0;
  const int x0 = (bandStart[region] - originX) * 2;
  const int x1 = (bandEnd[region] - originX) * 2;
  for (int y = 0; y < cropH * 2; y++) {
    unsigned char *row = pixels + stride * y;
    int rowCount = 0;
    for (int x = x0; x < x1; x++) {
      int blue = row[x * 4], green = row[x * 4 + 1];
      int red = row[x * 4 + 2], alpha = row[x * 4 + 3];
      bool hit = alpha > 185 &&
        ((region != 3 && blue > 135 && blue > green + 45 && blue > red + 80) ||
         (region == 3 && red > 145 && green > 145 && blue > 145));
      if (hit) { count++; rowCount++; sumY += y; }
    }
    if (rowCount > 0) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (rowCount > maxRow) maxRow = rowCount;
    }
  }

  // Timestamp and four five-value bands retain monitor.m's exact schema.
  printf("%.4f %.4f", tm, received);
  for (int i = 0; i < 4; i++) {
    if (i == region) {
      printf(" %d %.3f %.1f %.1f %d", count,
             count ? (sumY * .5 / count + originY) : 0,
             count ? (minY * .5 + originY) : 0,
             count ? (maxY * .5 + originY) : 0, maxRow);
    } else {
      printf(" 0 0 0 0 0");
    }
  }
  putchar('\n'); fflush(stdout);
  CVPixelBufferUnlockBaseAddress(p, kCVPixelBufferLock_ReadOnly);
}
@end

static NarrowWatch *worker;

int main(int argc, char **argv) {
  @autoreleasepool {
    if ((argc != 4 && argc != 5) || !CGPreflightScreenCaptureAccess()) return 5;
    int pid = atoi(argv[1]), seconds = atoi(argv[2]), offset = atoi(argv[3]);
    if (pid <= 0 || seconds < 1 || seconds > 300) return 6;
    const char *mode = argc == 5 ? argv[4] : "line";
    if (!strcmp(mode, "end")) region = 0;
    else if (!strcmp(mode, "line")) region = 1;
    else if (!strcmp(mode, "text")) region = 3;
    else return 6;
    originX = bandStart[region];
    originY = 430;
    cropW = bandEnd[region] - bandStart[region];
    cropH = 546 - originY;

    mach_timebase_info_data_t timebase;
    mach_timebase_info(&timebase);
    ratio = (double)timebase.numer / timebase.denom / 1000000.0;
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES
       onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *err) {
      if (err) { fprintf(stderr, "share error: %s\n", err.localizedDescription.UTF8String); exit(4); }
      SCDisplay *display = nil;
      for (SCDisplay *item in content.displays)
        if (item.displayID == CGMainDisplayID()) display = item;
      SCWindow *win = nil;
      for (SCWindow *item in content.windows) {
        if (item.owningApplication.processID == pid &&
            [item.owningApplication.bundleIdentifier isEqualToString:@"com.google.Chrome"] &&
            item.windowLayer == 0 && item.frame.size.width > 1100) {
          if (win) exit(7);
          win = item;
        }
      }
      if (!win || !display) { fprintf(stderr, "no test window\n"); exit(3); }
      windowX = (int)win.frame.origin.x;
      windowY = (int)win.frame.origin.y + offset;
      fprintf(stderr, "Test PID %d window %d size %.0fx%.0f mode %s crop %d,%d %dx%d\n",
              pid, win.windowID, win.frame.size.width, win.frame.size.height,
              mode, originX, originY, cropW, cropH);
      SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:display
                                                           includingWindows:@[win]];
      SCStreamConfiguration *cfg = [SCStreamConfiguration new];
      cfg.sourceRect = CGRectMake(windowX + originX, windowY + originY, cropW, cropH);
      cfg.width = cropW * 2;
      cfg.height = cropH * 2;
      cfg.minimumFrameInterval = CMTimeMake(1, 120);
      cfg.pixelFormat = kCVPixelFormatType_32BGRA;
      cfg.showsCursor = NO;
      cfg.queueDepth = 5;
      worker = [NarrowWatch new];
      stream = [[SCStream alloc] initWithFilter:filter configuration:cfg delegate:worker];
      NSError *e = nil;
      [stream addStreamOutput:worker type:SCStreamOutputTypeScreen
          sampleHandlerQueue:dispatch_queue_create("screen.narrow.sample", DISPATCH_QUEUE_SERIAL)
          error:&e];
      if (e) exit(2);
      [stream startCaptureWithCompletionHandler:^(NSError *startError) {
        if (startError) { fprintf(stderr, "%s\n", startError.localizedDescription.UTF8String); exit(1); }
        fprintf(stderr, "start %.3f\n", now_ms());
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, seconds * NSEC_PER_SEC),
                       dispatch_get_main_queue(), ^{
          [stream stopCaptureWithCompletionHandler:^(NSError *stopError) { exit(stopError ? 11 : 0); }];
        });
      }];
    }];
    dispatch_main();
  }
}
