#import <AppKit/AppKit.h>

/// Shows how much is unread on Airdust's Dock icon while Airdust is not open. The Dock loads it.
@interface AirdustDockTile : NSObject <NSDockTilePlugIn>
@property(strong) NSDockTile *tile;
@end

@implementation AirdustDockTile

- (void)setDockTile:(NSDockTile *)dockTile {
  NSDistributedNotificationCenter *center = NSDistributedNotificationCenter.defaultCenter;
  [center removeObserver:self];
  self.tile = dockTile;
  if (dockTile == nil) return;
  [center addObserver:self
             selector:@selector(unreadChanged:)
                 name:@"dev.stoff.airdust.unread"
               object:nil
   suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
  NSUserDefaults *notifier =
      [[NSUserDefaults alloc] initWithSuiteName:@"dev.stoff.airdust.notifier"];
  [self showUnread:[notifier integerForKey:@"unread"]];
}

- (void)unreadChanged:(NSNotification *)notification {
  [self showUnread:[notification.object integerValue]];
}

- (void)showUnread:(NSInteger)unread {
  self.tile.badgeLabel = unread > 0 ? @(unread).stringValue : nil;
}

@end
