/**
 * One piece of news about who you follow. A notification leads here. Website
 * twin: `apps/web/components/alerts/NoticeView.tsx`; the words are the server's.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { NOTICE_PAGE } from '@showbook/shared';

import { AlertCard, AlertHeading, AlertLink, AlertNote, AlertSmall } from '../../components/alerts/AlertParts';
import { Button } from '../../components/design-system';
import { SettingsScreen } from '../../components/settings/SettingsList';
import { Bell, Settings } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export default function NoticeScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: notice, error, refetch } = trpc.notices.get.useQuery({ id });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/discover'));

  const words = notice?.words;
  const line = (text: string) => <Text style={[styles.line, { color: colors.muted }]}>{text}</Text>;
  const open = () => {
    if (notice?.showId) router.push(`/show/${notice.showId}`);
    else if (words && notice?.announcementId) router.push({ pathname: '/discover', params: { show: notice.announcementId } });
    else router.push('/discover');
  };
  return (
    <SettingsScreen title={NOTICE_PAGE.title} onBack={back}>
      {notice === undefined ? (
        error ? (
          <AlertCard>
            <AlertHeading>{NOTICE_PAGE.failed}</AlertHeading>
            <Button label="Try again" onPress={() => void refetch()} />
          </AlertCard>
        ) : (
          <AlertCard>
            <AlertSmall>{NOTICE_PAGE.loading}</AlertSmall>
          </AlertCard>
        )
      ) : (
        <AlertCard testID="notice">
          {words ? (
            <>
              <Text style={[styles.kicker, { color: colors.muted }]}>{words.kicker}</Text>
              <AlertHeading>{words.title}</AlertHeading>
              {words.text ? line(words.text) : null}
              {words.text ? <AlertSmall>{words.where}</AlertSmall> : line(words.where)}
              {words.note ? <AlertNote Icon={Bell} title={words.note.title} text={words.note.text} /> : null}
              {words.why ? <AlertSmall>{words.why}</AlertSmall> : null}
            </>
          ) : (
            <>
              <AlertHeading>{notice ? notice.title : NOTICE_PAGE.gone}</AlertHeading>
              {line(notice ? NOTICE_PAGE.off : NOTICE_PAGE.goneText)}
            </>
          )}
          <Button label={words?.action ?? NOTICE_PAGE.discover} onPress={open} size="lg" fullWidth testID="notice-open" />
          <AlertLink Icon={Settings} label={NOTICE_PAGE.manage} onPress={() => router.push('/alerts')} role="link" />
        </AlertCard>
      )}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  kicker: { fontFamily: 'Figtree 700', fontSize: 12, lineHeight: 17, letterSpacing: 1.4, textTransform: 'uppercase' },
  line: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 23 },
});
