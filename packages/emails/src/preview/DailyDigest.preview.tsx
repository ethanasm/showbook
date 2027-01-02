import { DailyDigest } from '../DailyDigest';
import { sampleDigest } from './sample';

export default function Preview() {
  return <DailyDigest {...sampleDigest('news', 'https://showbook.local')} />;
}
