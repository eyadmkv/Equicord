# FollowUp

Save messages as personal follow-up tasks from the message context menu. Open the FollowUp inbox from the server list, jump back to saved messages, mark tasks complete, restore completed tasks, or delete them.

FollowUp stores only message and channel IDs, the save timestamp, and completion state in a dedicated local DataStore database. Message text and channel details are read from Discord's stores when available. It needs no separate service or account and intentionally excludes reminders, due dates, and cross-device sync.
