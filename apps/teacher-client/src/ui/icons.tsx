// Inline stroke icons (24px grid, 1.75 stroke). No icon-font download, no dependency.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function I({ size = 22, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const IconHome = (p: P) => <I {...p}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" /></I>;
export const IconToday = (p: P) => <I {...p}><rect x="3" y="4.5" width="18" height="17" rx="3" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /><circle cx="12" cy="15" r="2" /></I>;
export const IconCloud = (p: P) => <I {...p}><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1-.5 8.5H7Z" /></I>;
export const IconCloudCheck = (p: P) => <I {...p}><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1-.5 8.5H7Z" /><path d="m9.5 13.5 2 2 3.5-4" /></I>;
export const IconCloudOff = (p: P) => <I {...p}><path d="M3 3l18 18" /><path d="M8.5 6.2A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1 2.2 7.4M17 18H7a4.5 4.5 0 0 1-1.7-8.66" /></I>;
export const IconUpload = (p: P) => <I {...p}><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1-.5 8.5H7Z" /><path d="M12 16v-5M9.5 13.5 12 11l2.5 2.5" /></I>;
export const IconRefresh = (p: P) => <I {...p}><path d="M20 11a8 8 0 0 0-14.9-3.5M4 13a8 8 0 0 0 14.9 3.5" /><path d="M5 3.5v4h4M19 20.5v-4h-4" /></I>;
export const IconBack = (p: P) => <I {...p}><path d="M15 5l-7 7 7 7" /></I>;
export const IconChevron = (p: P) => <I {...p}><path d="m9 5 7 7-7 7" /></I>;
export const IconSearch = (p: P) => <I {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></I>;
export const IconClose = (p: P) => <I {...p}><path d="M6 6l12 12M18 6 6 18" /></I>;
export const IconCheck = (p: P) => <I {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></I>;
export const IconAlert = (p: P) => <I {...p}><path d="M12 3.5 2.5 20h19L12 3.5Z" /><path d="M12 10v4.5M12 17.5v.01" /></I>;
export const IconBook = (p: P) => <I {...p}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /></I>;
export const IconPencil = (p: P) => <I {...p}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></I>;
export const IconPlus = (p: P) => <I {...p}><path d="M12 5v14M5 12h14" /></I>;
export const IconChat = (p: P) => <I {...p}><path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.45L3.5 20.5l1.55-4.3A8.5 8.5 0 1 1 20.5 11.5Z" /><path d="M8.5 10.5h7M8.5 13.5h4.5" /></I>;
export const IconSms = (p: P) => <I {...p}><rect x="3" y="4.5" width="18" height="13" rx="3" /><path d="m8 17.5-2.5 3v-3M7.5 11h.01M12 11h.01M16.5 11h.01" /></I>;
export const IconPrint = (p: P) => <I {...p}><path d="M7 8V3.5h10V8" /><rect x="3" y="8" width="18" height="9" rx="2.5" /><path d="M7 14h10v6.5H7z" /><path d="M17 11h.01" /></I>;
export const IconCopy = (p: P) => <I {...p}><rect x="8.5" y="8.5" width="12" height="12" rx="2.5" /><path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5" /></I>;
export const IconShare = (p: P) => <I {...p}><circle cx="18" cy="5.5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="18.5" r="2.5" /><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" /></I>;
export const IconFamily = (p: P) => <I {...p}><circle cx="8" cy="6" r="2.5" /><circle cx="16.5" cy="7.5" r="2" /><path d="M3.5 20v-4.5A4.5 4.5 0 0 1 12.5 15.5V20" /><path d="M13.5 13a3.5 3.5 0 0 1 7 2v5" /></I>;
export const IconGlobe = (p: P) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></I>;
export const IconLogout = (p: P) => <I {...p}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 16l-4-4 4-4M6 12h10" /></I>;
export const IconTrash = (p: P) => <I {...p}><path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13" /></I>;
export const IconSun = (p: P) => <I {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></I>;
export const IconMoon = (p: P) => <I {...p}><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" /></I>;
export const IconAuto = (p: P) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor" stroke="none" /></I>;
export const IconDevice = (p: P) => <I {...p}><rect x="5" y="2.5" width="14" height="19" rx="3" /><path d="M11 18.5h2" /></I>;
export const IconShield = (p: P) => <I {...p}><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" /><path d="m9 12 2 2 4-4" /></I>;
export const IconNote = (p: P) => <I {...p}><path d="M5 4h14v11l-5 5H5V4Z" /><path d="M14 20v-5h5M8.5 9h7M8.5 12.5h4" /></I>;
export const IconMapPin = (p: P) => <I {...p}><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></I>;

export const IconShieldOff = (p: P) => <I {...p}><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" /><path d="M12 8.5v4M12 15.5v.01" /></I>;
export const IconUsers = (p: P) => <I {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5" /><path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4M17.5 14.8c2.2.6 3.6 2.4 4 5.2" /></I>;
export const IconFile = (p: P) => <I {...p}><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8l-5-5Z" /><path d="M14 3v5h5M8.5 13h7M8.5 16.5h5" /></I>;
export const IconDownload = (p: P) => <I {...p}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" /></I>;
export const IconUploadFile = (p: P) => <I {...p}><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" /></I>;
export const IconActivity = (p: P) => <I {...p}><path d="M3 12h4l2.5-6 5 12 2.5-6h4" /></I>;
export const IconChart = (p: P) => <I {...p}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></I>;
export const IconInfo = (p: P) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.01" /></I>;
export const IconLock = (p: P) => <I {...p}><rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></I>;
export const IconSparkle = (p: P) => <I {...p}><path d="M12 3.5 13.8 9 19.5 10.8 13.8 12.6 12 18.5 10.2 12.6 4.5 10.8 10.2 9Z" /><path d="M19 3v3M17.5 4.5h3" /></I>;
export const IconSchool = (p: P) => <I {...p}><path d="M3 9.5 12 4l9 5.5-9 5.5-9-5.5Z" /><path d="M6.5 11.5v4.5c1.5 1.5 3.4 2.3 5.5 2.3s4-.8 5.5-2.3v-4.5M21 9.5v6" /></I>;
export const IconHistory = (p: P) => <I {...p}><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M3.5 4.5v4h4M12 8v4.5l3 2" /></I>;

// Developmental domains — each has a distinct icon so colour is never the only signal.
export const IconLearning = (p: P) => <I {...p}><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" /></I>;
export const IconLanguage = (p: P) => <I {...p}><path d="M4 5h16v11H9l-5 4V5Z" /><path d="M8.5 9.5h7M8.5 12.5h4.5" /></I>;
export const IconHeart = (p: P) => <I {...p}><path d="M12 20s-7.5-4.6-7.5-10A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7.5 3c0 5.4-7.5 10-7.5 10Z" /></I>;
export const IconRun = (p: P) => <I {...p}><circle cx="14" cy="4.5" r="1.8" /><path d="m7 21 3.5-6 3 2.5V22M6 11.5 9 8h5l2.5 3.5 3 .5M10.5 15l1.5-7" /></I>;
export const IconHand = (p: P) => <I {...p}><path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6.5 7-2.5 0-4-1.2-5.5-3.5L3.3 14a1.5 1.5 0 0 1 2.4-1.8L8 15" /></I>;

// Subjects
export const IconLeaf = (p: P) => <I {...p}><path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15" /><path d="M5 19 13 11" /></I>;
export const IconAbacus = (p: P) => <I {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M3.5 9h17M3.5 15h17" /><circle cx="8" cy="9" r="1.2" fill="currentColor" /><circle cx="12" cy="15" r="1.2" fill="currentColor" /><circle cx="16" cy="9" r="1.2" fill="currentColor" /></I>;
export const IconLetters = (p: P) => <I {...p}><path d="M4 18 8.5 6 13 18M5.5 14h6M15 10.5c.6-.8 1.5-1.2 2.5-1.2 1.6 0 2.5 1 2.5 2.5V18M20 14h-2.3c-1.6 0-2.7.8-2.7 2s1 2 2.3 2c1.2 0 2.2-.7 2.7-1.6" /></I>;
