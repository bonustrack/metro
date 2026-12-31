import { memo, type ReactElement } from 'react';
import { Path } from 'react-native-svg';
import { CentralIconBase, type CentralIconBaseProps } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/CentralIconBase';
import { IconArrowDown } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowDown';
import { IconArrowBoxRight } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowBoxRight';
import { IconPencil } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPencil';
import { IconHammer } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconHammer';
import { IconLock } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconLock';
import { IconPin } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPin';
import { IconThumbtack } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconThumbtack';
import { IconAgents } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconAgents';
import { IconAudio } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconAudio';
import { IconCircleMinus } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCircleMinus';
import { IconFilter1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFilter1';
import { IconFilter2 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFilter2';
import { IconCloud } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCloud';
import { IconCloudOff } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCloudOff';
import { IconCloudDownload } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCloudDownload';
import { IconChevronBottom } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChevronBottom';
import { IconTrashCan } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconTrashCan';
import { IconChatBubbles } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChatBubbles';
import { IconChart1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChart1';
import { IconArrowLeft } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowLeft';
import { IconArrowRight } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowRight';
import { IconArrowUp } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowUp';
import { IconBookmark } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconBookmark';
import { IconAiBotHead } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconAiBotHead';
import { IconBrain } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconBrain';
import { IconColumns3Wide } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconColumns3Wide';
import { IconBubble3 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconBubble3';
import { IconBuildings } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconBuildings';
import { IconChart3 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChart3';
import { IconCheckmark1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCheckmark1';
import { IconChainLink1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChainLink1';
import { IconEmail1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconEmail1';
import { IconChevronGrabberVertical } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChevronGrabberVertical';
import { IconChevronRight } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChevronRight';
import { IconChevronLeft } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChevronLeft';
import { IconChip } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChip';
import { IconCircleBanSign } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCircleBanSign';
import { IconCircleCheck } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCircleCheck';
import { IconClock } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconClock';
import { IconPause as IconPauseFilled } from '@central-icons-react-native/round-filled-radius-1-stroke-2/IconPause';
import { IconPlay as IconPlayFilled } from '@central-icons-react-native/round-filled-radius-1-stroke-2/IconPlay';
import { IconStar as IconStarFilled } from '@central-icons-react-native/round-filled-radius-1-stroke-2/IconStar';
import { IconStar } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconStar';
import { IconPause } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPause';
import { IconPlay } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPlay';
import { IconQuestionmarkCircle } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconQuestionmarkCircle';
import { IconDotGrid1x3Vertical } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconDotGrid1x3Vertical';
import { IconExclamationCircle } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconExclamationCircle';
import { IconCircleInfo } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCircleInfo';
import { IconFileText } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFileText';
import { IconFolder1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFolder1';
import { IconTag } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconTag';
import { IconFlag1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFlag1';
import { IconCircleDashed } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCircleDashed';
import { IconGrid } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconGrid';
import { IconGroup1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconGroup1';
import { IconHand5Finger } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconHand5Finger';
import { IconHome } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconHome';
import { IconImac } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconImac';
import { IconKey2 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconKey2';
import { IconMicrophone } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconMicrophone';
import { IconMoon } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconMoon';
import { IconPeople } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPeople';
import { IconPeopleCircle } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPeopleCircle';
import { IconPlusLarge } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPlusLarge';
import { IconProcessor } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconProcessor';
import { IconServer } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconServer';
import { IconSettingsGear2 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSettingsGear2';
import { IconSettingsSliderVer } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSettingsSliderVer';
import { IconShield } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconShield';
import { IconShieldCheck } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconShieldCheck';
import { IconSparklesThree } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSparklesThree';
import { IconSquarePlus } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSquarePlus';
import { IconSun } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSun';
import { IconRobot } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconRobot';
import { IconPlugin1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPlugin1';
import { IconSparkle } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSparkle';
import { IconChevronDownSmall } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconChevronDownSmall';
import { IconAnimatePath } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconAnimatePath';
import { IconArrowRotateClockwise } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowRotateClockwise';
import { IconArrowUpCircle } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconArrowUpCircle';
import { IconConsole } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconConsole';
import { IconCrossMedium } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCrossMedium';
import { IconMagnifyingGlass } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconMagnifyingGlass';
import { IconSquareBehindSquare1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSquareBehindSquare1';
import { IconUserAdd } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconUserAdd';
import { IconPaperclip1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconPaperclip1';
import { IconFileBend } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFileBend';
import { IconImages1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconImages1';
import { IconGauge } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconGauge';
import { IconEyeOpen } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconEyeOpen';
import { IconEyeSlash } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconEyeSlash';
import { IconGhost } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconGhost';
import { IconGlobe } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconGlobe';
import { IconAt } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconAt';
import { IconSidebarSimpleLeftWide } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSidebarSimpleLeftWide';
import { IconSidebarSimpleRightWide } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSidebarSimpleRightWide';
import { IconLayersThree } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconLayersThree';
import { IconCalendar1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCalendar1';
import { IconCrown } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCrown';
import { IconMagicBook } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconMagicBook';
import { IconFullscreen1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconFullscreen1';
import { Glyph, type CentralIcon } from '@stage-labs/kit/react-native/glyph';

const BUBBLE =
  'M12.363 3.007A9 9 0 0 0 3 12C3 13.4247 3.33104 14.7721 3.9204 15.9694C3.9709 16.072 3.98746 16.1883 3.96447 16.3003L3.14957 20.2712C3.07816 20.6191 3.38218 20.9285 3.73132 20.8632L7.83545 20.0953C7.94223 20.0753 8.05242 20.091 8.15059 20.1376C9.31767 20.6906 10.6227 21 12 21A9 9 0 0 0 20.942 13.016';
const SPARKLE =
  'M20.2405 4.18518L19.5436 2.37334C19.4571 2.14842 19.241 2 19 2C18.759 2 18.5429 2.14842 18.4564 2.37334L17.7595 4.18518C17.658 4.44927 17.4493 4.65797 17.1852 4.75955L15.3733 5.45641C15.1484 5.54292 15 5.75901 15 6C15 6.24099 15.1484 6.45708 15.3733 6.54359L17.1852 7.24045C17.4493 7.34203 17.658 7.55073 17.7595 7.81482L18.4564 9.62666C18.5429 9.85158 18.759 10 19 10C19.241 10 19.4571 9.85158 19.5436 9.62666L20.2405 7.81482C20.342 7.55073 20.5507 7.34203 20.8148 7.24045L22.6267 6.54359C22.8516 6.45708 23 6.24099 23 6C23 5.75901 22.8516 5.54292 22.6267 5.45641L20.8148 4.75955C20.5507 4.65797 20.342 4.44927 20.2405 4.18518Z';

const IconBubbleSparkle = memo(function IconBubbleSparkle(props: CentralIconBaseProps): ReactElement {
  return (
    <CentralIconBase {...props}>
      <Path d={BUBBLE} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path d={SPARKLE} fill="currentColor" />
    </CentralIconBase>
  );
});

const ICONS = {
  aiBot: IconAiBotHead,
  arrowDown: IconArrowDown,
  arrowLeft: IconArrowLeft,
  arrowRight: IconArrowRight,
  arrowUp: IconArrowUp,
  ban: IconCircleBanSign,
  book: IconMagicBook,
  brain: IconBrain,
  bookmark: IconBookmark,
  chartBar: IconChart3,
  chart: IconChart1,
  chat: IconBubble3,
  board: IconColumns3Wide,
  check: IconCheckmark1,
  link: IconChainLink1,
  mail: IconEmail1,
  checkCircle: IconCircleCheck,
  chevronDown: IconChevronDownSmall,
  chevronLeft: IconChevronLeft,
  chevronRight: IconChevronRight,
  chip: IconChip,
  cog: IconSettingsGear2,
  clock: IconClock,
  cloud: IconCloud,
  cloudOff: IconCloudOff,
  filter: IconFilter2,
  sliders: IconSettingsSliderVer,
  fullscreen: IconFullscreen1,
  funnel: IconFilter1,
  exclude: IconCircleMinus,
  pause: IconPause,
  pauseFilled: IconPauseFilled,
  plug: IconPlugin1,
  play: IconPlay,
  playFilled: IconPlayFilled,
  question: IconQuestionmarkCircle,
  robot: IconRobot,
  desktop: IconImac,
  documentText: IconFileText,
  dotsVertical: IconDotGrid1x3Vertical,
  exclamationCircle: IconExclamationCircle,
  infoCircle: IconCircleInfo,
  folder: IconFolder1,
  tag: IconTag,
  flag: IconFlag1,
  circleDashed: IconCircleDashed,
  hand: IconHand5Finger,
  home: IconHome,
  key: IconKey2,
  microphone: IconMicrophone,
  moon: IconMoon,
  officeBuilding: IconBuildings,
  plus: IconPlusLarge,
  processor: IconProcessor,
  selector: IconChevronGrabberVertical,
  server: IconServer,
  shield: IconShield,
  shieldCheck: IconShieldCheck,
  sparkle: IconSparkle,
  sparkles: IconSparklesThree,
  star: IconStar,
  starFilled: IconStarFilled,
  sun: IconSun,
  user: IconPeople,
  userCircle: IconPeopleCircle,
  users: IconGroup1,
  viewGrid: IconGrid,
  viewGridAdd: IconSquarePlus,
  close: IconCrossMedium,
  copy: IconSquareBehindSquare1,
  refresh: IconArrowRotateClockwise,
  route: IconAnimatePath,
  search: IconMagnifyingGlass,
  terminal: IconConsole,
  update: IconArrowUpCircle,
  userAdd: IconUserAdd,
  pencil: IconPencil,
  newChat: IconBubbleSparkle,
  tool: IconHammer,
  lock: IconLock,
  logout: IconArrowBoxRight,
  pin: IconPin,
  thumbtack: IconThumbtack,
  agents: IconAgents,
  audio: IconAudio,
  download: IconCloudDownload,
  chevronBottom: IconChevronBottom,
  trash: IconTrashCan,
  chats: IconChatBubbles,
  paperclip: IconPaperclip1,
  file: IconFileBend,
  image: IconImages1,
  gauge: IconGauge,
  sidebar: IconSidebarSimpleRightWide,
  sidebarLeft: IconSidebarSimpleLeftWide,
  layers: IconLayersThree,
  calendar: IconCalendar1,
  crown: IconCrown,
  eye: IconEyeOpen,
  eyeSlash: IconEyeSlash,
  ghost: IconGhost,
  globe: IconGlobe,
  at: IconAt,
};

export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size: number;
  color: string;
}

export function iconOf(name: IconName): CentralIcon {
  return ICONS[name];
}

export function Icon({ name, size, color }: IconProps): ReactElement {
  return <Glyph icon={ICONS[name]} size={size} color={color} />;
}
