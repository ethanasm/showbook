/** Starts, updates and ends the test widget and Live Activity, and shows what iOS says it has. */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { nextShow, showActivity } from '@/lib/native-preview-countdown';

export default function NativePreview(): React.JSX.Element {
  const [result, setResult] = React.useState('nothing yet');
  const act = (name: string, run: () => Promise<void> | void) => async () => {
    try {
      await run();
      const [entry] = await nextShow.getTimeline();
      setResult(`${name}: ${showActivity.getInstances().length} running, widget ${entry?.props.status ?? 'empty'}`);
    } catch (err) {
      setResult(`${name} failed: ${String(err)}`);
    }
  };
  const title = 'Test show';
  const buttons = {
    Start: act('started', () => {
      nextShow.updateSnapshot({ title, status: 'soon' });
      showActivity.start({ title, status: 'soon' }, 'showbook:///native-preview');
    }),
    Update: act('updated', async () => {
      nextShow.updateSnapshot({ title, status: 'now' });
      await Promise.all(showActivity.getInstances().map((a) => a.update({ title, status: 'now' })));
    }),
    End: act('ended', async () => {
      nextShow.updateSnapshot({ title, status: 'over' });
      await Promise.all(showActivity.getInstances().map((a) => a.end('immediate')));
    }),
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24, backgroundColor: 'white' }}>
      {Object.entries(buttons).map(([label, onPress]) => (
        <Pressable key={label} accessibilityRole="button" testID={`preview-${label}`} onPress={() => void onPress()}>
          <Text style={{ fontSize: 20 }}>{label}</Text>
        </Pressable>
      ))}
      <Text testID="preview-result">{result}</Text>
    </View>
  );
}
