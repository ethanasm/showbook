/**
 * Add a memory to a past show: photos, and words that go below the note that
 * is already there. The words go through the outbox, so they keep with no
 * signal. Photos need a connection. What failed stays on the screen, and what
 * was saved isn't sent again.
 */

import React from 'react';
import { ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { getHeadliner, InputMaxLength, type Memory, ticketDate, withMemory } from '@showbook/shared';

import { EditorHeader } from '../../../components/show-tabs/EditorHeader';
import { SheetField } from '../../../components/SheetField';
import { Button } from '../../../components/design-system';
import { ContentColumn } from '../../../components/design-system/ContentColumn';
import { useAuth } from '@/lib/auth';
import { getCacheOutbox } from '@/lib/cache/db';
import { savedCopy } from '@/lib/cache';
import { noteWithWaiting, waitingFor } from '@/lib/cache/waiting';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Check, Image as ImageIcon, StickyNote, X } from '@/lib/icons';
import { MAX_SELECTION, OverQuotaError, pickMediaFromLibrary, uploadFile, type SelectedFile } from '@/lib/media';
import { makeUploadServer } from '@/lib/media/server';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { useNetwork, useOfflineSync } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export default function MemoryScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const showId = typeof params.id === 'string' ? params.id : '';
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const { online } = useNetwork();
  const auth = useAuth();
  const authRef = React.useRef(auth);
  authRef.current = auth;
  const detail = trpc.shows.detail.useQuery({ showId }, { enabled: showId !== '' });
  const show = detail.data;
  // What is still waiting to sync is part of the note too.
  const { entries } = useOfflineSync();
  const original = noteWithWaiting(show ?? {}, waitingFor(showId, entries))?.trim();

  const [text, setText] = React.useState('');
  const [photos, setPhotos] = React.useState<SelectedFile[]>([]);
  const [status, setStatus] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const saving = status !== null;
  // The words are in, or there were none: only photos are left to send.
  const retry = failed !== null && photos.length > 0 && !text.trim();
  // Kept while the same words are tried again, so they are only added once.
  const memory = React.useRef<Memory | null>(null);
  // Photos carry on if the person leaves, but nothing pulls them back.
  const here = React.useRef(true);
  React.useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const back = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace(`/show/${showId}`);
  };

  const choose = async (): Promise<void> => {
    try {
      const picked = await pickMediaFromLibrary({ photosOnly: true });
      if (picked.cancelled) return;
      setFailed(null);
      setPhotos((was) =>
        [...was, ...picked.files.filter((file) => !was.some((p) => p.uri === file.uri))].slice(0, MAX_SELECTION),
      );
    } catch {
      setFailed("Couldn't open your photos. Try again.");
    }
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    const words = text.trim();
    if (!words && photos.length === 0) {
      setFailed('Add a photo or a note.');
      return;
    }
    setFailed(null);
    setStatus('Saving');
    let done = 'Memory saved';
    if (words) {
      const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
      const saved = savedCopy<{ notes?: string | null; memoryIds?: string[] }>(queryClient, detailKey);
      if (memory.current?.text !== words) memory.current = { id: randomUUID(), text: words };
      const added = memory.current;
      try {
        const outcome = await saveOrQueue({
          mutation: 'shows.addMemory',
          input: { showId, ...added },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.shows.addMemory.mutate(input),
          optimistic: {
            snapshot: saved.snapshot,
            apply: () => {
              void queryClient.cancelQueries({ queryKey: detailKey });
              saved.change((prev) => (prev ? { ...prev, ...withMemory(prev, added) } : prev));
            },
            rollback: saved.rollback,
          },
          reconcile: () => void utils.shows.detail.invalidate({ showId }),
        });
        if (outcome.status === 'queued') done = queuedMessage(outcome);
        memory.current = null;
        setText('');
      } catch (err) {
        setFailed(toUserMessage(err, "Couldn't save. What you wrote is still here, so try again."));
        setStatus(null);
        return;
      }
    }
    const kept = words ? 'Your note is saved. ' : '';
    if (photos.length > 0 && !online) {
      setFailed(`${kept}Photos need a connection, so try again when you're back online.`);
      setStatus(null);
      return;
    }
    const server = makeUploadServer(utils.client);
    for (const [i, file] of photos.entries()) {
      setStatus(photos.length > 1 ? `Photo ${i + 1} of ${photos.length}` : 'Adding photo');
      try {
        await uploadFile(file, { server, showId, getAuthToken: () => authRef.current.token });
        setPhotos((was) => was.filter((p) => p.uri !== file.uri));
      } catch (err) {
        const why = err instanceof OverQuotaError ? err.message : "A photo didn't upload. Try again or remove it.";
        void utils.media.listForShow.invalidate({ showId });
        if (here.current) {
          setFailed(`${kept}${why}`);
          setStatus(null);
        } else showToast({ kind: 'error', text: "A photo didn't upload." });
        return;
      }
    }
    if (photos.length > 0) void utils.media.listForShow.invalidate({ showId });
    showToast({ kind: 'success', text: done });
    if (here.current) back();
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
      <EditorHeader title="Add a memory" onBack={back} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: insets.bottom + 32 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <ContentColumn kind="form" style={styles.form} testID="memory-form">
          {show ? (
            <View style={styles.head}>
              <Text accessibilityRole="header" style={[styles.name, { color: colors.ink }]}>
                {getHeadliner(show)}
              </Text>
              <Text style={[styles.small, { color: colors.muted }]}>{ticketDate(show, { withYear: true })}</Text>
            </View>
          ) : null}
          <Button
            fullWidth
            variant="secondary"
            label={photos.length > 0 ? 'Choose another photo' : 'Choose a photo'}
            leftIcon={<ImageIcon size={18} color={colors.ink} strokeWidth={2} />}
            disabled={saving}
            onPress={() => void choose()}
            testID="memory-choose"
          />
          {photos.length > 0 ? (
            <View style={styles.photos}>
              {photos.map((photo, i) => (
                <View key={photo.uri} style={[styles.photo, { backgroundColor: colors.surfaceRaised }]}>
                  <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove photo ${i + 1}`}
                    disabled={saving}
                    onPress={() => setPhotos((was) => was.filter((p) => p.uri !== photo.uri))}
                    style={[styles.remove, { backgroundColor: colors.bg }]}
                  >
                    <X size={18} color={colors.ink} strokeWidth={2} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          {original ? (
            <View testID="memory-original" style={[styles.old, { backgroundColor: colors.surfaceRaised }]}>
              <StickyNote size={20} color={colors.ink} strokeWidth={2} />
              <View style={styles.oldText}>
                <Text style={[styles.oldTitle, { color: colors.ink }]}>Your original note</Text>
                <Text style={[styles.small, { color: colors.muted }]}>{original}</Text>
              </View>
            </View>
          ) : null}
          <SheetField
            label={original ? 'Add to your note' : 'Your note'}
            placeholder="What will you remember?"
            value={text}
            onChangeText={setText}
            editable={!saving}
            maxLength={InputMaxLength.notes}
            multiline
            testID="memory-text"
          />
          {failed ? (
            <Text accessibilityRole="alert" style={[styles.small, { color: colors.danger }]}>
              {failed}
            </Text>
          ) : null}
          <Button
            fullWidth
            size="lg"
            label={status ?? (retry ? `Retry photo${photos.length > 1 ? 's' : ''}` : 'Save memory')}
            leftIcon={saving ? undefined : <Check size={18} color={colors.accentText} strokeWidth={2.4} />}
            disabled={saving}
            onPress={() => void save()}
            testID="memory-save"
          />
        </ContentColumn>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  form: { gap: 20 },
  head: { gap: 4 },
  name: { ...TYPE_RAMP.sectionTitle, fontFamily: 'Figtree 800', letterSpacing: -0.36 },
  small: { ...TYPE_RAMP.bodySmall },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photo: { width: 104, height: 104, borderRadius: RADII.md, overflow: 'hidden' },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.88,
  },
  old: { flexDirection: 'row', gap: 14, padding: 16, borderRadius: RADII.md },
  oldText: { flex: 1, minWidth: 0, gap: 4 },
  oldTitle: { ...TYPE_RAMP.body, fontFamily: 'Figtree 700' },
});
