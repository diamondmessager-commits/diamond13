// UI hints only — the server enforces every permission on every request.
export const PERM_GROUPS = [
  { title: 'General', items: [['VIEW_CHANNEL', 'View channels'], ['READ_HISTORY', 'Read message history'], ['CREATE_INVITES', 'Create invites']] },
  { title: 'Text', items: [['SEND_MESSAGES', 'Send messages'], ['ATTACH_FILES', 'Upload files'], ['ADD_REACTIONS', 'Add reactions']] },
  { title: 'Voice', items: [['CONNECT', 'Join voice'], ['SPEAK', 'Speak'], ['VIDEO', 'Use camera'], ['STREAM', 'Share screen']] },
  { title: 'Moderation', items: [['MANAGE_MESSAGES', 'Delete messages'], ['PIN_MESSAGES', 'Pin messages'], ['MUTE_MEMBERS', 'Mute voice members'], ['TIMEOUT_MEMBERS', 'Timeout members'], ['KICK_MEMBERS', 'Kick members'], ['BAN_MEMBERS', 'Ban members'], ['HANDLE_REPORTS', 'Handle reports']] },
  { title: 'Management', items: [['MANAGE_CHANNELS', 'Manage channels'], ['MANAGE_SERVER', 'Manage server'], ['MANAGE_ROLES', 'Manage roles'], ['MANAGE_INVITES', 'Manage all invites'], ['MANAGE_MEMBERS', 'Manage members'], ['ADMINISTRATOR', 'Administrator (everything)']] }
];
export const CHANNEL_PERMS = ['VIEW_CHANNEL', 'READ_HISTORY', 'SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS', 'CONNECT', 'SPEAK', 'VIDEO', 'STREAM', 'MANAGE_MESSAGES', 'PIN_MESSAGES', 'MUTE_MEMBERS'];
export const PERM_LABEL = Object.fromEntries(PERM_GROUPS.flatMap((g) => g.items));
