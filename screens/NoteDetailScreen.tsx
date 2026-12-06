import React, { useState, useContext, useEffect, useMemo } from 'react';
import { Dimensions, Alert, Keyboard } from 'react-native';
import {
    Textarea, TextareaInput,
    Text,
    Icon,
    Input, InputField,
    Toast, ToastTitle, ToastDescription,
    Box,
    Center,
    HStack, VStack,
    Pressable,
    useToast,
    Heading,
    Divider,
    ScrollView,
    Button, ButtonIcon,
} from '@gluestack-ui/themed';
import theme from '../resources/theme.json';
import { useTranslation } from 'react-i18next';
import { MynoteContext } from '../context/mynoteContext';
import { MynoteContextType, ScreenType } from '../@types/mynote.d';
import { encrypt, decrypt } from '../utils/crypto';
import { retrieveNoteDetail, updateNote } from '../utils/dbhelper';
import { ArrowLeft, ChevronDown, CircleX, Pencil, PencilOff, Search, SquarePen } from 'lucide-react-native';

const deviceWidth = Dimensions.get('window').width;
const contentWidth = deviceWidth - theme.content_margin;

type RouteParams = {
    itemid: string;
    notetag: string;
    backto: string;
    searchtext?: string;  // search to run as soon as the note opens
};

type NoteDetailScreenProps = {
    route: { params: RouteParams };
    navigation: any;
};

type TextSelectionProps = {
    start: number;
    end?: number;
}

type TapMeasure = {
    lineStart: number;  // offset of the tapped line within the note
    text: string;       // visible text of the tapped line
    clickX: number;     // tap position measured from the start of the line
    fallback: number;   // rough offset to use if measuring does not complete
};

// Appended to every measured prefix so trailing spaces are counted in its width.
const MEASURE_SENTINEL = '|';

export function NoteDetailScreen({ route, navigation }: NoteDetailScreenProps): JSX.Element {
    const { mynoteConfig, changeScreen } = useContext(MynoteContext) as MynoteContextType;
    const { t } = useTranslation();
    const [notecontent, setNotecontent] = useState<string>('');
    const [updatable, setUpdatable] = useState<boolean>(true);
    const [detailUpdated, setDetailUpdated] = useState<boolean>(false);
    const [searchText, setSearchText] = useState<string>('');
    const [searchStartFrom, setSearchStartFrom] = useState<number>(0);
    const { itemid, notetag, backto, searchtext } = route.params;
    const [edit, setEdit] = useState<boolean>(false);
    const [toLocate, setToLocate] = useState<boolean>(false);
    // The query the current results belong to; empty when no search is active.
    const [activeQuery, setActiveQuery] = useState<string>('');
    const [currentMatch, setCurrentMatch] = useState<number>(0);
    // Bumped on every search / next so the view scrolls even if the match index is unchanged.
    const [jumpSeq, setJumpSeq] = useState<number>(0);
    const [viewportHeight, setViewportHeight] = useState<number>(0);
    const [contentHeight, setContentHeight] = useState<number>(0);
    const scrollViewRef = React.useRef<any>(null);
    const [originalContent, setOriginalContent] = useState<string>('');
    const [lines, setLines] = useState<Array<{ text: string; x: number; y: number; height: number; width: number }>>([]);
    // A tapped line waiting for its character positions to be measured (see switchToEdit).
    const [tapMeasure, setTapMeasure] = useState<TapMeasure | null>(null);
    const tapWidthsRef = React.useRef<Array<number | undefined>>([]);
    const tapTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const [textSelection, setTextSelection] = useState<TextSelectionProps | undefined>(undefined);

    const toast = useToast();

    const textareaInputRef = React.useRef<any>(null);
    // const textareaInputRef = React.useRef<TextInput>(null);  <== Will have error in vscode, however runs fine

    const stringToScreenType = (inString: string): ScreenType => {
        if (inString === 'NoteMain') {
            return ScreenType.NOTE_MAIN;
        } else if (inString === 'NewNote') {
            return ScreenType.NEW_NOTE;
        } else if (inString === 'NoteDetail') {
            return ScreenType.NOTE_DETAIL;
        } else if (inString === 'BrowseNote') {
            return ScreenType.BROWSE_NOTE;
        } else if (inString === 'SearchExistingNotes') {
            return ScreenType.SEARCH_NOTE;
        } else if (inString === 'ImportNote') {
            return ScreenType.IMPORT_NOTE;
        } else {
            return ScreenType.HOME;
        }
    };

    const updateCallback = (rtnCode: string) => {
        if (rtnCode === '00') {
            toast.show({
                placement: 'top',
                duration: theme.toast_delay_duration,
                onCloseComplete: () => {
                    navigation.navigate('BrowseNote');
                    changeScreen(ScreenType.BROWSE_NOTE);
                },
                render: ({ id }) => {
                    const toastId = 'success-toast-' + id;
                    return (
                        <Toast nativeID={toastId} action="attention" variant="solid" bgColor={mynoteConfig.config.favColor} >
                            <VStack space="xs" w="80%" >
                                <ToastTitle>{t('message')}</ToastTitle>
                                <ToastDescription>
                                    {t('note_update_success')}
                                </ToastDescription>
                            </VStack>
                        </Toast>
                    );
                },
            });
        } else {
            toast.show({
                placement: 'top',
                duration: theme.toast_delay_duration,
                render: ({ id }) => {
                    const toastId = 'fail-toast-' + id;
                    return (
                        <Toast nativeID={toastId} action="attention" variant="solid" bgColor={theme.toast_fail_bg_color} >
                            <VStack space="xs" w="80%" >
                                <ToastTitle>{t('message')}</ToastTitle>
                                <ToastDescription>
                                    {t('note_update_failed')}
                                </ToastDescription>
                            </VStack>
                        </Toast>
                    );
                },
            });
        }
    };

    const updateCallbackNotBack = (rtnCode: string) => {
        if (rtnCode === '00') {
            toast.show({
                placement: 'top',
                duration: theme.toast_delay_duration,
                render: ({ id }) => {
                    const toastId = 'success-toast-' + id;
                    return (
                        <Toast nativeID={toastId} action="attention" variant="solid" bgColor={mynoteConfig.config.favColor} >
                            <VStack space="xs" w="80%" >
                                <ToastTitle>{t('message')}</ToastTitle>
                                <ToastDescription>
                                    {t('note_update_success')}
                                </ToastDescription>
                            </VStack>
                        </Toast>
                    );
                },
            });
        } else {
            toast.show({
                placement: 'top',
                duration: theme.toast_delay_duration,
                render: ({ id }) => {
                    const toastId = 'fail-toast-' + id;
                    return (
                        <Toast nativeID={toastId} action="attention" variant="solid" bgColor={theme.toast_fail_bg_color} >
                            <VStack space="xs" w="80%" >
                                <ToastTitle>{t('message')}</ToastTitle>
                                <ToastDescription>
                                    {t('note_update_failed')}
                                </ToastDescription>
                            </VStack>
                        </Toast>
                    );
                },
            });
        }
    };

    const decryptText = (rtnCode: string, encryptedText: string) => {
        if (rtnCode === '00') {
            const decryptedText = decrypt(encryptedText, mynoteConfig.config.encryptionkey);
            if (decryptedText) {
                setNotecontent(decryptedText);
                setOriginalContent(decryptedText);
                setUpdatable(true);

                // Opened from "search in existing notes": show that search straight away.
                const initialQuery = (searchtext || '').trim();
                if (initialQuery) {
                    setSearchText(initialQuery);
                    setActiveQuery(initialQuery);
                    setCurrentMatch(0);
                    setJumpSeq(seq => seq + 1);
                }
            } else {
                setNotecontent(encryptedText);
                setUpdatable(false);
                toast.show({
                    placement: 'top',
                    duration: theme.toast_delay_duration,
                    render: ({ id }) => {
                        const toastId = 'fail-toast-' + id;
                        return (
                            <Toast nativeID={toastId} action="attention" variant="solid" bgColor={theme.toast_fail_bg_color} >
                                <VStack space="xs" w="80%" >
                                    <ToastTitle>{t('message')}</ToastTitle>
                                    <ToastDescription>
                                        {t('note_not_decrypted')}
                                    </ToastDescription>
                                </VStack>
                            </Toast>
                        );
                    },
                });
            }
        } else {
            toast.show({
                placement: 'top',
                duration: theme.toast_delay_duration,
                onCloseComplete: () => {
                    navigation.navigate('BrowseNote');
                    changeScreen(ScreenType.BROWSE_NOTE);
                },
                render: ({ id }) => {
                    const toastId = 'fail-toast-' + id;
                    return (
                        <Toast nativeID={toastId} action="attention" variant="solid" bgColor={theme.toast_fail_bg_color} >
                            <VStack space="xs" w="80%" >
                                <ToastTitle>{t('message')}</ToastTitle>
                                <ToastDescription>
                                    {t('note_not_found')}
                                </ToastDescription>
                            </VStack>
                        </Toast>
                    );
                },
            });
        }
    };

    useEffect(() => {
        retrieveNoteDetail(Number(itemid), decryptText);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [itemid]);

    useEffect(() => {
        changeScreen(ScreenType.NOTE_DETAIL);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (toLocate) {
            locateTextArea();
            setToLocate(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [toLocate]);

    const confirmCancel = () => {
        if (originalContent !== notecontent) {
            Alert.alert(
                t('confirm_exit_title'),
                t('confirm_exit_body'),
                [
                    {
                        text: t('save'),
                        onPress: () => {
                            const tmpTxt = encrypt(notecontent, mynoteConfig.config.encryptionkey);
                            updateNote(Number(itemid), tmpTxt, updateCallback);
                            navigation.navigate(backto);
                            changeScreen(stringToScreenType(backto));
                        },
                    },
                    {
                        text: t('not_save'),
                        onPress: () => {
                            navigation.navigate(backto);
                            changeScreen(stringToScreenType(backto));
                        },
                    },
                ],
                { cancelable: false }
            );
        } else {
            navigation.navigate(backto);
            changeScreen(stringToScreenType(backto));
        }
    };

    const locateTextArea = () => {
        setTextSelection({
            start: searchStartFrom,
            end: searchStartFrom,
        });

        textareaInputRef?.current?.focus();
    };

    // Start offsets of every (non-overlapping, case-insensitive) occurrence of the active query.
    const matches = useMemo(() => {
        const result: number[] = [];
        if (!activeQuery) {
            return result;
        }
        const haystack = notecontent.toLowerCase();
        const needle = activeQuery.toLowerCase();
        let inx = haystack.indexOf(needle);
        while (inx > -1) {
            result.push(inx);
            inx = haystack.indexOf(needle, inx + needle.length);
        }
        return result;
    }, [notecontent, activeQuery]);

    const matchIndex = matches.length > 0 ? Math.min(currentMatch, matches.length - 1) : -1;

    // Character offset in the note at which each rendered line starts.
    const lineStartOffsets = (): number[] => {
        const starts: number[] = [];
        let cursor = 0;
        for (const line of lines) {
            if (!notecontent.startsWith(line.text, cursor)) {
                const found = notecontent.indexOf(line.text, cursor);
                if (found > -1) {
                    cursor = found;
                }
            }
            starts.push(cursor);
            cursor += line.text.length;
        }
        return starts;
    };

    // Vertical centre of the rendered line that contains the given character offset.
    const lineCenterForOffset = (offset: number): number | undefined => {
        const starts = lineStartOffsets();
        for (let i = 0; i < lines.length; i++) {
            if (offset < starts[i] + lines[i].text.length) {
                return lines[i].y + lines[i].height / 2;
            }
        }
        if (lines.length > 0) {
            const last = lines[lines.length - 1];
            return last.y + last.height / 2;
        }
        return undefined;
    };

    // View mode: bring the current occurrence to the middle of the screen.
    useEffect(() => {
        if (edit || matchIndex < 0 || !scrollViewRef.current || viewportHeight === 0) {
            return;
        }
        const center = lineCenterForOffset(matches[matchIndex]);
        if (center === undefined) {
            return;
        }
        const maxScroll = Math.max(0, contentHeight - viewportHeight);
        const target = Math.min(Math.max(0, center - viewportHeight / 2), maxScroll);
        scrollViewRef.current.scrollTo({ x: 0, y: target, animated: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jumpSeq, matchIndex, lines, viewportHeight, contentHeight, edit]);

    const showNotFound = () => {
        toast.show({
            placement: 'top',
            duration: theme.toast_delay_duration,
            render: ({ id }) => {
                const toastId = 'end-toast-' + id;
                return (
                    <Toast nativeID={toastId} action="attention" variant="solid" bgColor={theme.toast_fail_bg_color} >
                        <VStack space="xs" w="80%" >
                            <ToastTitle>{t('message')}</ToastTitle>
                            <ToastDescription>
                                {t('search_not_found')}
                            </ToastDescription>
                        </VStack>
                    </Toast>
                );
            },
        });
    };

    const goToMatch = (index: number, offsets: number[], query: string) => {
        setCurrentMatch(index);
        setJumpSeq(seq => seq + 1);
        if (edit) {
            setTextSelection({
                start: offsets[index],
                end: offsets[index] + query.length,
            });
            textareaInputRef?.current?.focus();
        }
    };

    const runSearch = () => {
        const query = searchText.trim();
        if (!query) {
            return;
        }
        if (query === activeQuery && matches.length > 0) {
            // Searching the same text again behaves like "next".
            nextMatch();
            return;
        }
        if (!edit) {
            Keyboard.dismiss();
        }
        const haystack = notecontent.toLowerCase();
        const needle = query.toLowerCase();
        const offsets: number[] = [];
        let inx = haystack.indexOf(needle);
        while (inx > -1) {
            offsets.push(inx);
            inx = haystack.indexOf(needle, inx + needle.length);
        }
        setActiveQuery(query);
        if (offsets.length > 0) {
            goToMatch(0, offsets, query);
        } else {
            setCurrentMatch(0);
            setTextSelection(undefined);
            showNotFound();
        }
    };

    const nextMatch = () => {
        if (matches.length === 0) {
            return;
        }
        // Past the last occurrence, start over from the first one.
        goToMatch((matchIndex + 1) % matches.length, matches, activeQuery);
    };

    const clearSearch = () => {
        setActiveQuery('');
        setCurrentMatch(0);
    };

    const otherMatchColor = /^#[0-9a-fA-F]{6}$/.test(mynoteConfig.config.favColor)
        ? mynoteConfig.config.favColor + '55'
        : '#FFE08A';

    // Note text split into plain and highlighted pieces; the current occurrence stands out.
    const renderHighlightedContent = () => {
        const parts: React.ReactNode[] = [];
        let cursor = 0;
        matches.forEach((start, i) => {
            if (start > cursor) {
                parts.push(notecontent.substring(cursor, start));
            }
            const end = start + activeQuery.length;
            parts.push(
                <Text
                    key={'match-' + start}
                    color={theme.major_text_color}
                    bg={i === matchIndex ? mynoteConfig.config.favColor : otherMatchColor}>
                    {notecontent.substring(start, end)}
                </Text>
            );
            cursor = end;
        });
        if (cursor < notecontent.length) {
            parts.push(notecontent.substring(cursor));
        }
        return parts;
    };

    const enterEditAt = (offset: number) => {
        if (tapTimerRef.current) {
            clearTimeout(tapTimerRef.current);
            tapTimerRef.current = null;
        }
        setTapMeasure(null);
        setSearchText('');
        clearSearch();
        setSearchStartFrom(Math.max(0, Math.min(offset, notecontent.length)));
        setEdit(true);
        setToLocate(true);
    };

    // Tapping the note in view mode switches to edit mode with the cursor at the tapped character.
    const switchToEdit = (event: any) => {
        if (lines.length === 0) {
            enterEditAt(notecontent.length);
            return;
        }
        const clickX = event.nativeEvent.locationX;
        const clickY = event.nativeEvent.locationY;

        const row = lines.findIndex(line => clickY < line.y + line.height);
        if (row === -1) {
            // Below the last line: put the cursor at the very end.
            enterEditAt(notecontent.length);
            return;
        }

        const line = lines[row];
        const lineStart = lineStartOffsets()[row];
        const text = line.text.replace(/[\r\n]+$/, '');
        const x = clickX - (line.x || 0);

        if (text.length === 0 || x <= 0) {
            enterEditAt(lineStart);
            return;
        }
        if (x >= line.width) {
            enterEditAt(lineStart + text.length);
            return;
        }

        // Characters have different widths, so measure where each one ends on this line
        // (hidden render below) and pick the gap closest to the tap.
        const fallback = lineStart + Math.round((text.length * x) / line.width);
        tapWidthsRef.current = new Array(text.length + 1).fill(undefined);
        if (tapTimerRef.current) {
            clearTimeout(tapTimerRef.current);
        }
        tapTimerRef.current = setTimeout(() => enterEditAt(fallback), 600);
        setTapMeasure({ lineStart, text, clickX: x, fallback });
    };

    const onTapPrefixMeasured = (index: number, width: number) => {
        if (!tapMeasure) {
            return;
        }
        const widths = tapWidthsRef.current;
        widths[index] = width;
        if (widths.some(w => w === undefined)) {
            return;
        }
        const base = widths[0] as number;
        let best = 0;
        let bestDistance = Number.MAX_VALUE;
        for (let i = 0; i < widths.length; i++) {
            const distance = Math.abs((widths[i] as number) - base - tapMeasure.clickX);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = i;
            }
        }
        enterEditAt(tapMeasure.lineStart + best);
    };

    useEffect(() => {
        return () => {
            if (tapTimerRef.current) {
                clearTimeout(tapTimerRef.current);
            }
        };
    }, []);

    const notetagFix = notetag.length > 20 ? notetag.substring(0, 12) + "..."  + notetag.substring(notetag.length - 5, notetag.length ) : notetag;

    return (
        <Box flex={1} bg="white" width="100%" alignSelf="center">
            <HStack w="98%" bg="transparent" p="$3" alignItems="center" justifyContent="space-between" >
                <Pressable
                    cursor="pointer"
                    mt={2}
                    ml={2}
                    onPress={() => {
                        if (detailUpdated) {
                            confirmCancel();
                        } else {
                            navigation.navigate(backto);
                            changeScreen(stringToScreenType(backto));
                        }
                    }}>
                    <Icon mb="$1" ml="$2" as={ArrowLeft} color={theme.major_text_color} size="lg" />
                </Pressable>
                <Heading size="md" color={theme.major_text_color}>
                    {notetagFix}
                </Heading>
                <HStack bg="transparent" justifyContent="center" alignItems="center" w="35%">
                    <Button w="10%"
                        borderRadius="$full"
                        size="xs"
                        bg="transparent"
                        onPress={() => {
                            if (edit && detailUpdated) {
                                if (originalContent !== notecontent) {
                                    Alert.alert(
                                        t('confirm_exit_title'),
                                        t('confirm_exit_body'),
                                        [
                                            {
                                                text: t('save'),
                                                onPress: () => {
                                                    let tmpTxt = encrypt(notecontent, mynoteConfig.config.encryptionkey);
                                                    updateNote(Number(itemid), tmpTxt, updateCallbackNotBack);
                                                    setOriginalContent(notecontent);
                                                    setEdit(!edit);
                                                },
                                            },
                                            {
                                                text: t('not_save'),
                                                onPress: () => {
                                                    setNotecontent(originalContent);
                                                    setEdit(!edit);
                                                },
                                            },
                                        ],
                                        { cancelable: false }
                                    );
                                } else {
                                    setEdit(!edit);
                                }
                            } else {
                                setEdit(!edit);
                            }
                        }}
                    >
                        <ButtonIcon as={edit ? PencilOff : Pencil} $pressed-bgColor={theme.bg_highlight_color} color={mynoteConfig.config.favColor} size="xs" />
                    </Button>
                    <Input borderWidth={0} w="75%">
                        <InputField type="text"
                            value={searchText}
                            placeholder={t('search_text')}
                            selectionColor={mynoteConfig.config.favColor}
                            returnKeyType="search"
                            onSubmitEditing={runSearch}
                            onChangeText={(text: string) => {
                                setSearchText(text);
                                setSearchStartFrom(0);
                                if (text.trim() !== activeQuery) {
                                    clearSearch();
                                }
                            }} />
                    </Input>
                    <Button w="15%"
                        borderRadius="$full"
                        size="xs"
                        bg="transparent"
                        opacity={!searchText || searchText.trim().length === 0 ? 0.5 : 1}
                        disabled={!searchText || searchText.trim().length === 0}
                        onPress={runSearch}
                    >
                        <ButtonIcon as={Search} size="xs" color={mynoteConfig.config.favColor} />
                    </Button>
                </HStack>
            </HStack>
            <Divider my="$2" bg="lightgrey" />
            {activeQuery !== '' && (
                <HStack px="$4" pb="$2" alignItems="center" justifyContent="flex-end" space="md">
                    <Text size="sm" color={theme.minor_text_color}>
                        {matches.length > 0
                            ? t('search_match_count', { current: matchIndex + 1, total: matches.length })
                            : t('search_not_found')}
                    </Text>
                    {matches.length > 0 && (
                        <Button
                            size="xs"
                            borderRadius="$full"
                            bg={mynoteConfig.config.favColor}
                            onPress={nextMatch}
                        >
                            <Text size="sm" color="white" mr="$1">{t('search_next')}</Text>
                            <ButtonIcon as={ChevronDown} size="xs" color="white" />
                        </Button>
                    )}
                </HStack>
            )}
            {!edit && (
                <ScrollView
                    ref={scrollViewRef}
                    onLayout={(event: any) => {
                        setViewportHeight(event.nativeEvent.layout.height);
                    }}
                    onContentSizeChange={(_w: number, h: number) => {
                        setContentHeight(h);
                    }}>
                    {/* Tapping the empty space below a short note edits at the end of the note. */}
                    <Pressable minHeight={viewportHeight} onPress={() => enterEditAt(notecontent.length)}>
                    <Box w="100%" width={contentWidth} ml={theme.content_margin / 8} mr={theme.content_margin / 8} alignSelf="center">
                        <Text
                            textAlign="left"
                            onTextLayout={event => {
                                setLines(event.nativeEvent.lines);
                            }}
                            onPress={switchToEdit}>
                            {matches.length > 0 ? renderHighlightedContent() : notecontent}
                        </Text>
                        {tapMeasure && (
                            <Box position="absolute" top={0} left={0} width={100000} opacity={0} pointerEvents="none">
                                {Array.from({ length: tapMeasure.text.length + 1 }, (_unused, i) => (
                                    <Text
                                        key={'tap-prefix-' + i}
                                        position="absolute"
                                        top={0}
                                        left={0}
                                        numberOfLines={1}
                                        onLayout={(event: any) => {
                                            onTapPrefixMeasured(i, event.nativeEvent.layout.width);
                                        }}>
                                        {tapMeasure.text.substring(0, i) + MEASURE_SENTINEL}
                                    </Text>
                                ))}
                            </Box>
                        )}
                    </Box>
                    </Pressable>
                </ScrollView>
            )}
            <Center justifyContent="flex-start" flex={1}>
                <Box width={contentWidth} ml={theme.content_margin / 8} mr={theme.content_margin / 8}>
                    {edit && (
                        <Textarea w="100%" h="100%" borderWidth={0} >
                            <TextareaInput placeholder={t('note_area')} value={notecontent}
                                onChangeText={(text: string) => {
                                    setNotecontent(text);
                                    setDetailUpdated(true);
                                    setTextSelection(undefined);
                                }}
                                onTouchEnd={() => { setTextSelection(undefined); }}
                                selection={textSelection}
                                ref={textareaInputRef}
                                selectionColor={mynoteConfig.config.favColor}
                                autoCorrect={false}
                                maxLength={10240000}
                            />
                        </Textarea>
                    )}
                </Box>
            </Center>
            <HStack bg={mynoteConfig.config.favColor} alignItems="center" >
                <Pressable
                    cursor="pointer"
                    opacity={!edit || !updatable || notecontent.trim() === '' ? 0.5 : 1}
                    py="$3"
                    flex={1}
                    disabled={!edit || !updatable || notecontent.trim() === ''}
                    onPress={() => {
                        let tmpTxt = encrypt(notecontent, mynoteConfig.config.encryptionkey);
                        updateNote(Number(itemid), tmpTxt, updateCallback);
                    }}>
                    <Center>
                        <Icon mb="$1" as={SquarePen} color="white" size="sm" />
                        <Text color="white" >
                            {t('save')}
                        </Text>
                    </Center>
                </Pressable>
                <Pressable
                    cursor="pointer"
                    py="$2"
                    flex={1}
                    onPress={() => {
                        if (detailUpdated) {
                            confirmCancel();
                        } else {
                            navigation.navigate(backto);
                            changeScreen(stringToScreenType(backto));
                        }
                    }}>
                    <Center>
                        <Icon mb="$1" as={CircleX} color="white" size="sm" />
                        <Text color="white" >
                            {t('cancel')}
                        </Text>
                    </Center>
                </Pressable>
            </HStack>
        </Box>
    );
}
