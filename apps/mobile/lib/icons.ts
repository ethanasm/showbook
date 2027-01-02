// Every lucide icon the app uses, imported one file at a time.
//
// Metro doesn't tree-shake, so `import { X } from 'lucide-react-native'`
// ships the package's whole icon set (~2 MB, about 30% of the JS bundle
// before this module). Import icons from here instead; ESLint blocks any
// other lucide-react-native import. To add an icon, find its file under
// node_modules/lucide-react-native/dist/esm/icons/ (the barrel's export
// table in dist/esm/lucide-react-native.mjs maps legacy names like `Home`
// to their current file) and add a line below.
//
// Lucide sometimes renames icon files in minor releases, keeping the old
// name only as a barrel alias. If a lucide bump breaks typecheck here,
// look the export name up in that table again and point the line at the
// new file.

export type { LucideIcon, LucideProps } from 'lucide-react-native';

export { default as AlarmClock } from 'lucide-react-native/icons/alarm-clock';
export { default as AlertCircle } from 'lucide-react-native/icons/circle-exclamation-point';
export { default as AlertTriangle } from 'lucide-react-native/icons/triangle-exclamation-point';
export { default as ArrowLeft } from 'lucide-react-native/icons/arrow-left';
export { default as ArrowRight } from 'lucide-react-native/icons/arrow-right';
export { default as ArrowRightLeft } from 'lucide-react-native/icons/arrow-right-left';
export { default as ArrowUpRight } from 'lucide-react-native/icons/arrow-up-right';
export { default as Ban } from 'lucide-react-native/icons/ban';
export { default as Bell } from 'lucide-react-native/icons/bell';
export { default as BellOff } from 'lucide-react-native/icons/bell-off';
export { default as Bookmark } from 'lucide-react-native/icons/bookmark';
export { default as BookmarkCheck } from 'lucide-react-native/icons/bookmark-check';
export { default as BookmarkPlus } from 'lucide-react-native/icons/bookmark-plus';
export { default as Calendar } from 'lucide-react-native/icons/calendar';
export { default as CalendarCheck } from 'lucide-react-native/icons/calendar-check';
export { default as CalendarDays } from 'lucide-react-native/icons/calendar-days';
export { default as CalendarPlus } from 'lucide-react-native/icons/calendar-plus';
export { default as CalendarSync } from 'lucide-react-native/icons/calendar-sync';
export { default as Camera } from 'lucide-react-native/icons/camera';
export { default as Check } from 'lucide-react-native/icons/check';
export { default as CheckCircle } from 'lucide-react-native/icons/circle-check-big';
export { default as ChevronDown } from 'lucide-react-native/icons/chevron-down';
export { default as ChevronLeft } from 'lucide-react-native/icons/chevron-left';
export { default as ChevronRight } from 'lucide-react-native/icons/chevron-right';
export { default as ChevronUp } from 'lucide-react-native/icons/chevron-up';
export { default as CircleCheck } from 'lucide-react-native/icons/circle-check';
export { default as CirclePlus } from 'lucide-react-native/icons/circle-plus';
export { default as Info } from 'lucide-react-native/icons/info';
export { default as StickyNote } from 'lucide-react-native/icons/sticky-note';
export { default as Circle } from 'lucide-react-native/icons/circle';
export { default as CircleSlash } from 'lucide-react-native/icons/circle-slash';
export { default as CircleMinus } from 'lucide-react-native/icons/circle-minus';
export { default as Clock } from 'lucide-react-native/icons/clock';
export { default as Clock3 } from 'lucide-react-native/icons/clock-3';
export { default as ClockAlert } from 'lucide-react-native/icons/clock-alert';
export { default as Compass } from 'lucide-react-native/icons/compass';
export { default as Copy } from 'lucide-react-native/icons/copy';
export { default as CreditCard } from 'lucide-react-native/icons/credit-card';
export { default as Database } from 'lucide-react-native/icons/database';
export { default as Disc3 } from 'lucide-react-native/icons/disc-3';
export { default as Download } from 'lucide-react-native/icons/download';
export { default as Drama } from 'lucide-react-native/icons/drama';
export { default as ExternalLink } from 'lucide-react-native/icons/external-link';
export { default as Eye } from 'lucide-react-native/icons/eye';
export { default as EyeOff } from 'lucide-react-native/icons/eye-off';
export { default as Film } from 'lucide-react-native/icons/film';
export { default as Filter } from 'lucide-react-native/icons/funnel';
export { default as GripVertical } from 'lucide-react-native/icons/grip-vertical';
export { default as Hash } from 'lucide-react-native/icons/hash';
export { default as Heart } from 'lucide-react-native/icons/heart';
export { default as HelpCircle } from 'lucide-react-native/icons/circle-question-mark';
export { default as Home } from 'lucide-react-native/icons/house';
export { default as IdCard } from 'lucide-react-native/icons/id-card';
export { default as Image } from 'lucide-react-native/icons/image';
export { default as Import } from 'lucide-react-native/icons/import';
export { default as Inbox } from 'lucide-react-native/icons/inbox';
export { default as Library } from 'lucide-react-native/icons/library';
export { default as Link } from 'lucide-react-native/icons/link';
export { default as Link2 } from 'lucide-react-native/icons/link-2';
export { default as List } from 'lucide-react-native/icons/list';
export { default as ListMusic } from 'lucide-react-native/icons/list-music';
export { default as Lock } from 'lucide-react-native/icons/lock';
export { default as LogOut } from 'lucide-react-native/icons/log-out';
export { default as CloudSun } from 'lucide-react-native/icons/cloud-sun';
export { default as Mail } from 'lucide-react-native/icons/mail';
export { default as Map } from 'lucide-react-native/icons/map';
export { default as MapPin } from 'lucide-react-native/icons/map-pin';
export { default as MessageCircle } from 'lucide-react-native/icons/message-circle';
export { default as MicVocal } from 'lucide-react-native/icons/mic-vocal';
export { default as MoreHorizontal } from 'lucide-react-native/icons/ellipsis';
export { default as Music } from 'lucide-react-native/icons/eighth-notes';
export { default as Navigation } from 'lucide-react-native/icons/navigation';
export { default as Pause } from 'lucide-react-native/icons/pause';
export { default as Pencil } from 'lucide-react-native/icons/pencil';
export { default as Play } from 'lucide-react-native/icons/play';
export { default as Plus } from 'lucide-react-native/icons/plus';
export { default as RefreshCcw } from 'lucide-react-native/icons/refresh-ccw';
export { default as RefreshCw } from 'lucide-react-native/icons/refresh-cw';
export { default as RotateCcw } from 'lucide-react-native/icons/rotate-ccw';
export { default as ScanLine } from 'lucide-react-native/icons/scan-line';
export { default as Search } from 'lucide-react-native/icons/search';
export { default as Settings } from 'lucide-react-native/icons/settings';
export { default as Shield } from 'lucide-react-native/icons/shield';
export { default as ShieldCheck } from 'lucide-react-native/icons/shield-check';
export { default as SlidersHorizontal } from 'lucide-react-native/icons/sliders-horizontal';
export { default as Smile } from 'lucide-react-native/icons/face-slightly-smiling';
export { default as Sparkles } from 'lucide-react-native/icons/sparkles';
export { default as Star } from 'lucide-react-native/icons/star';
export { default as Sun } from 'lucide-react-native/icons/sun';
export { default as Tag } from 'lucide-react-native/icons/tag';
export { default as Tent } from 'lucide-react-native/icons/tent';
export { default as Smartphone } from 'lucide-react-native/icons/smartphone';
export { default as Ticket } from 'lucide-react-native/icons/ticket';
export { default as TicketCheck } from 'lucide-react-native/icons/ticket-check';
export { default as Trash2 } from 'lucide-react-native/icons/trash';
export { default as User } from 'lucide-react-native/icons/user';
export { default as UserRound } from 'lucide-react-native/icons/user-round';
export { default as Users } from 'lucide-react-native/icons/users';
export { default as Wallet } from 'lucide-react-native/icons/wallet';
export { default as WandSparkles } from 'lucide-react-native/icons/wand-sparkles';
export { default as WifiOff } from 'lucide-react-native/icons/wifi-off';
export { default as X } from 'lucide-react-native/icons/x';
export { default as ZoomIn } from 'lucide-react-native/icons/zoom-in';
