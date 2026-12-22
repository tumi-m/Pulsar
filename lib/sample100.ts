/**
 * Timed sample connections, from Sample100-ext.
 *
 * Sample100 (Van Balen 2011; Van Balen, Serrà & Haro 2012) is the reference
 * set researchers use to test sample identification. Sample100-ext re-marked it
 * by ear: musicians noted the start and end of every occurrence in both records
 * to about a quarter of a second (Bhattacharjee, Meresman Higgs, Sandler &
 * Benetos, "Refining Music Sample Identification with a Self-Supervised Graph
 * Neural Network", ISMIR 2025, arXiv:2506.14684).
 *
 * What is kept here is the fact of each connection and where its first
 * occurrence starts, in seconds, on the release the annotators used. A pair is
 * timed only when the 2011 and the 2025 annotation agree; where they don't, it
 * is listed with no time rather than with a guess. `coarse` marks the few that
 * only the 2011 set timed, to the nearest second.
 */

import type { CatalogSample } from "./samples-catalog";

/** [seconds into the song, seconds into the record it takes from] */
export type Moment = readonly [inSong: number, inSource: number];

export interface TimedSample extends CatalogSample {
  moments: readonly Moment[];
  coarse?: boolean;
}

export const SAMPLE100_CITATION =
  "Sample100-ext, Bhattacharjee, Meresman Higgs, Sandler & Benetos, ISMIR 2025";
export const SAMPLE100_URL = "https://arxiv.org/abs/2506.14684";

type Row = readonly [
  artist: string,
  title: string,
  year: string,
  sourceArtist: string,
  sourceTitle: string,
  sourceYear: string,
  note: string,
  moments: readonly Moment[],
  flags?: { partial?: boolean; coarse?: boolean },
];

const ROWS: readonly Row[] = [
  // ── New York, 1986 to 1994 ────────────────────────────────
  ["Beastie Boys", "Rhymin & Stealin", "1986", "Led Zeppelin", "When the Levee Breaks", "1971", "John Bonham's drums, from the first bar", [[1.4, 0]]],
  ["Beastie Boys", "Brass Monkey", "1986", "Wild Sugar", "Bring It Here", "1981", "The horns and drums", [[0.5, 1]]],
  ["Beastie Boys", "Time to Get Ill", "1986", "Barry White", "I'm Gonna Love You Just a Little More Baby", "1973", "Drums and piano, for a bar at a time", [[39.5, 12.9]]],
  ["Beastie Boys", "Rock Hard", "1984", "AC/DC", "Back in Black", "1980", "The guitar riff, never cleared", [[13, 5.5]]],
  ["Beastie Boys", "Egg Man", "1989", "Curtis Mayfield", "Superfly", "1972", "The bassline", [[0, 0]], { coarse: true }],
  ["Eric B. & Rakim", "I Know You Got Soul", "1987", "Bobby Byrd", "I Know You Got Soul", "1971", "The groove, and the title", [[9.5, 0.5]]],
  ["Eric B. & Rakim", "I Know You Got Soul", "1987", "Funkadelic", "You'll Like It Too", "1981", "The drums, cut together from several bars", [[0, 0.5]]],
  ["Eric B. & Rakim", "Lyrics of Fury", "1988", "James Brown", "Funky Drummer", "1970", "Clyde Stubblefield's break, one bar", [[0.1, 322]]],
  ["Public Enemy", "Rebel Without a Pause", "1987", "The J.B.'s", "The Grunt", "1970", "The saxophone squeal", [[11.9, 0.7]]],
  ["Public Enemy", "Rebel Without a Pause", "1987", "James Brown", "Funky Drummer", "1970", "The break, under the squeal", [[11.9, 321.9]]],
  ["Public Enemy", "911 Is a Joke", "1990", "Sound Experience", "Devil with the Bust", "1974", "The groove, pitched down", [[1, 18.3]]],
  ["Public Enemy", "Welcome to the Terrordome", "1990", "Dyke & the Blazers", "Let a Woman Be a Woman - Let a Man Be a Man", "1969", "The drum break", [[4.5, 106.9]]],
  ["LL Cool J", "The Breakthrough", "1987", "Isaac Hayes", "Breakthrough", "1974", "The drum break", [[0, 1.2]]],
  ["LL Cool J", "Around the Way Girl", "1990", "The Honey Drippers", "Impeach the President", "1973", "The drum break", [[0.6, 0.4]]],
  ["LL Cool J", "Mama Said Knock You Out", "1990", "James Brown", "Funky Drummer", "1970", "Clyde Stubblefield's break, one bar", [[11.7, 322]]],
  ["Big Daddy Kane", "Ain't No Half-Steppin'", "1988", "The Emotions", "Blind Alley", "1972", "The piano, bass and drums of the intro", [[2.4, 0.6]]],
  ["EPMD", "Jane", "1988", "Joe Tex", "Papa Was Too", "1966", "Drums and guitar", [[7.1, 8.7]]],
  ["Nice & Smooth", "Funky for You", "1989", "The Honey Drippers", "Impeach the President", "1973", "The drum break", [[3.1, 0.4]]],
  ["Biz Markie", "Just a Friend", "1989", "Freddie Scott", "(You) Got What I Need", "1968", "The piano and the chorus, replayed and sung again", [[2.6, 0.4]], { partial: true }],
  ["Biz Markie", "Just a Friend", "1989", "Lee Dorsey", "Get Out of My Life, Woman", "1966", "The drum break", []],
  ["3rd Bass", "The Oval Office", "1989", "Sir Joe Quarterman & Free Soul", "I'm Gonna Get You", "1974", "The groove, under most of the track", [[5.4, 107.2], [44.6, 1.1]]],
  ["De La Soul", "Eye Know", "1989", "The Mad Lads", "Make This Young Lady Mine", "1969", "Guitar and brass", [[0, 0.2], [53.1, 4.9]]],
  ["De La Soul", "Eye Know", "1989", "Otis Redding", "(Sittin' On) The Dock of the Bay", "1968", "The whistle at the end of the record", [[26.1, 141.6]]],
  ["De La Soul", "Eye Know", "1989", "Lee Dorsey", "Get Out of My Life, Woman", "1966", "The drum break", []],
  ["De La Soul", "Change in Speak", "1989", "Cymande", "Bra", "1972", "Bass, drums and guitar", [[9.2, 0]]],
  ["De La Soul", "Change in Speak", "1989", "The Mad Lads", "No Strings Attached", "1969", "The groove and the voices", [[0.2, 0.3]]],
  ["De La Soul", "Change in Speak", "1989", "The Monkees", "Mary, Mary", "1967", "The drums", [[0.2, 0.2]]],
  ["De La Soul", "De La Orgee", "1989", "Barry White", "I'm Gonna Love You Just a Little More Baby", "1973", "The drums", [[0.3, 1.6]]],
  ["A Tribe Called Quest", "Can I Kick It?", "1990", "Lou Reed", "Walk on the Wild Side", "1972", "The double bass slide", [[3.8, 0]]],
  ["A Tribe Called Quest", "Jazz (We've Got)", "1991", "The Five Stairsteps", "Don't Change Your Love", "1968", "The drum break", [[10.9, 0]]],
  ["A Tribe Called Quest", "Scenario (Remix)", "1992", "The Emotions", "Blind Alley", "1972", "The drums", [[18.4, 1.2]]],
  ["Nikki D", "Lettin' Off Steam", "1990", "The Politicians", "Free Your Mind", "1972", "Bass, then bass and synthesiser", [[16, 3.5]]],
  ["Salt-N-Pepa", "I Desire", "1986", "The Winstons", "Amen, Brother", "1969", "The Amen break, distorted", [[7.5, 87.4]]],
  ["Salt-N-Pepa", "I Desire", "1986", "7th Wonder", "Daisy Lady", "1979", "Drums and percussion", [[60.5, 1.2]]],
  ["Kris Kross", "Jump", "1992", "The Jackson 5", "I Want You Back", "1969", "The bassline, up a semitone", [[0, 5.9]]],
  ["Kris Kross", "Jump", "1992", "Ohio Players", "Funky Worm", "1972", "The whining synthesiser", [[0, 137.7]]],
  ["Kris Kross", "Jump", "1992", "The Honey Drippers", "Impeach the President", "1973", "The drum break", [[0, 0.4]]],
  ["House of Pain", "Jump Around", "1992", "Bob & Earl", "Harlem Shuffle", "1963", "The horn fanfare, once, to open the song", [[0, 0]]],
  ["Pete Rock & CL Smooth", "Straighten It Out", "1992", "Ernie Hines", "Our Generation", "1972", "The groove and the vocal", [[8.8, 38.2]]],
  ["Naughty by Nature", "Hip Hop Hooray", "1992", "The Five Stairsteps", "Don't Change Your Love", "1968", "The drum break", [[8.4, 0.8]]],
  ["Fat Joe", "Flow Joe", "1993", "Lee Dorsey", "Get Out of My Life, Woman", "1966", "The drum break", [[20, 1]], { coarse: true }],
  ["Wu-Tang Clan", "Protect Ya Neck", "1993", "The J.B.'s", "The Grunt", "1970", "The saxophone squeal", [[39.9, 0.6]]],
  ["Wu-Tang Clan", "C.R.E.A.M.", "1993", "The Charmels", "As Long as I've Got You", "1967", "The piano, under every verse", [[21.4, 0.2]]],
  ["Wu-Tang Clan", "Tearz", "1993", "Wendy Rene", "After Laughter (Comes Tears)", "1964", "The organ, and the chorus whole", [[27.2, 6], [37.3, 0]]],
  ["Wu-Tang Clan", "Wu-Tang Clan Ain't Nuthing ta F' Wit", "1993", "Joe Tex", "Papa Was Too", "1966", "The drums, faint and filtered", [[16.5, 0.7]]],
  ["The Beatnuts", "Let Off a Couple", "1994", "Monty Alexander", "Love and Happiness", "1974", "Bass, drums and piano", [[0, 53.2]]],
  ["Common", "In My Own World (Check the Method)", "1994", "Clyde McPhatter", "Mixed Up Cup", "1970", "The drum break", [[37.6, 0.7]]],
  ["O.C.", "Time's Up", "1994", "Les DeMerle", "A Day in the Life", "1968", "Bass and drums, looped to the end", [[0.9, 0]]],
  ["Nas", "Memory Lane (Sittin' in da Park)", "1994", "Lee Dorsey", "Get Out of My Life, Woman", "1966", "The drum break", [[10.6, 0]]],
  ["The Notorious B.I.G.", "Respect", "1994", "KC & The Sunshine Band", "I Get Lifted", "1975", "The groove", [[0, 0.5]]],

  // ── Los Angeles and the Bay ───────────────────────────────
  ["N.W.A", "Straight Outta Compton", "1988", "The Winstons", "Amen, Brother", "1969", "The Amen break, slowed down", [[20.9, 87.4]]],
  ["N.W.A", "Straight Outta Compton", "1988", "Funkadelic", "You'll Like It Too", "1981", "The drums", []],
  ["N.W.A", "F*** tha Police", "1988", "James Brown", "Funky Drummer", "1970", "Clyde Stubblefield's break", []],
  ["Ice Cube", "A Bird in the Hand", "1991", "The Five Stairsteps", "Don't Change Your Love", "1968", "The drum break", [[5.5, 0.7]]],
  ["Cypress Hill", "Real Estate", "1991", "All the People", "Cramp Your Style", "1972", "Bass and drums, for an instant", [[113, 4.8]]],
  ["DJ Qbert", "Eight", "1994", "Gary Numan", "Films", "1979", "Drums and synthesiser", [[54.4, 6.2]]],
  ["Ras Kass", "Rasassination", "1998", "Johnny Pate", "Shaft in Africa", "1973", "The brass, with the drums covered", [[5.4, 18.3]]],
  ["Dr. Dre", "The Next Episode", "2000", "David McCallum", "The Edge", "1967", "The guitar and strings", [[9.9, 5.3]]],
  ["Jurassic 5", "Quality Control", "2000", "Blowfly", "Outro", "1973", "The groove and the crowd", [[6.1, 3.1]]],

  // ── Everywhere, after 1996 ────────────────────────────────
  ["Blackstreet", "No Diggity", "1996", "Bill Withers", "Grandma's Hands", "1971", "Guitar, foot-tap and hum", [[0.4, 1.3]]],
  ["Will Smith", "Miami", "1997", "The Whispers", "And the Beat Goes On", "1980", "The whole disco groove", [[0.3, 0.6]]],
  ["Killah Priest", "One Step", "1998", "William Bell", "I Forgot to Be Your Lover", "1968", "Guitar and strings", [[12.7, 6.9]]],
  ["Jay-Z", "Big Pimpin'", "1999", "Hossam Ramzy", "Khusara Khusara", "1994", "The flute, from an Egyptian standard by Baligh Hamdi", [[0.2, 0.4]]],
  ["Eminem", "Stan", "2000", "Dido", "Thank You", "1998", "The first verse, as the chorus", [[1.5, 35.8]]],
  ["Common", "The Light", "2000", "Bobby Caldwell", "Open Your Eyes", "1980", "The vocal and the keys", [[63.3, 63]]],
  ["Ghostface Killah", "Nutmeg", "2000", "Eddie Holman", "It's Over", "1977", "Strings, bass and drums", [[21.9, 24.9]]],
  ["Ghostface Killah", "The Grain", "2000", "Rufus Thomas", "(Do the) Funky Penguin", "1971", "Drums and shouts, pitched up", [[15.9, 0.7]]],
  ["Ghostface Killah", "The Grain", "2000", "Rufus Thomas", "The Breakdown (Part 2)", "1971", "Drums, bass and voice", [[0.2, 14]]],
  ["Ghostface Killah", "Apollo Kids", "2000", "Solomon Burke", "Cool Breeze", "1972", "The strings", [[20, 3]], { coarse: true }],
  ["M.O.P.", "Cold as Ice", "2000", "Foreigner", "Cold as Ice", "1977", "The piano and the chorus", [[19.1, 8.8]]],
  ["M.O.P.", "Ante Up", "2000", "Sam & Dave", "Soul Sister, Brown Sugar", "1969", "One blast of the horns", [[0, 4]]],
  ["Shyne", "Bad Boyz", "2000", "Grace Jones", "Nightclubbing", "1981", "Drums and voice", [[13.1, 6.5]]],
  ["Prodigy", "Keep It Thoro", "2000", "Jack Mayborn", "Music People", "1978", "The horns", [[5.8, 0], [32.2, 4.6]]],
  ["Capone-N-Noreaga", "Invincible", "2000", "Jimmie & Vella", "Hey Boy Over There", "1968", "The voices and the band", [[7.6, 7.3]]],
  ["Black Rob", "Whoa!", "2000", "Raymond Lefèvre", "The Days of Pearly Spencer", "1967", "The brass stabs", [[0.4, 32.5]]],
  ["The Avalanches", "Since I Left You", "2000", "Lamont Dozier", "Take Off Your Make Up", "1973", "The drums, from start to finish", [[15.9, 1]]],
  ["Cormega", "American Beauty", "2001", "The Southside Movement", "I've Been Watching You", "1973", "The groove, pitched up", [[0.3, 1.3]]],
  ["Nas", "One Mic", "2001", "Barry White", "I'm Gonna Love You Just a Little More Baby", "1973", "The drums", [[56.8, 1.6]]],
  ["Asheru", "Mood Swing", "2002", "Duke Ellington & John Coltrane", "In a Sentimental Mood", "1963", "Ellington's piano, then Coltrane's line replayed", [[10.9, 1.1], [85.1, 11.9]]],
  ["Non Phixion", "Rock Stars", "2002", "The Bar-Kays", "In the Hole", "1969", "Bass, drums and guitar", [[10.3, 8], [13.6, 45.5]]],
  ["Nas", "Get Down", "2002", "James Brown", "The Boss", "1973", "Guitar, bass and brass", [[0.5, 66.7], [59, 15.2]]],
  ["Nas", "Get Down", "2002", "The Blackbyrds", "Rock Creek Park", "1975", "The strings and keys", [[135.3, 0.6]]],
  ["Nas", "Get Down", "2002", "James Brown", "Funky Drummer", "1970", "Clyde Stubblefield's break", [[135.3, 321.9]]],
  ["Kanye West", "We Major", "2005", "Orange Krush", "Action", "1982", "The drums", [[0, 5.2]]],
  ["Jay-Z", "Empire State of Mind", "2009", "Isaac Hayes", "Breakthrough", "1974", "The drums", [[0, 1.2]]],
  ["Jay-Z", "Show Me What You Got", "2006", "Johnny Pate", "Shaft in Africa", "1973", "The brass, pitched down", [[14.3, 18.4]]],
  ["Jay-Z", "Roc Boys (And the Winner Is)...", "2007", "Menahan Street Band", "Make the Road by Walking", "2006", "The horns", [[0, 68.8], [5.8, 74.6]]],
  ["Lil Wayne", "Dr. Carter", "2008", "David Axelrod", "Holy Thursday", "1968", "Bass, drums and brass", [[20.6, 23.4]]],
];

export const TIMED_SAMPLES: readonly TimedSample[] = ROWS.map(
  ([artist, title, year, sourceArtist, sourceTitle, sourceYear, note, moments, flags]) => ({
    artist,
    title,
    year,
    sourceArtist,
    sourceTitle,
    sourceYear,
    note,
    moments,
    ...(flags?.partial ? { partial: true } : {}),
    ...(flags?.coarse ? { coarse: true } : {}),
  }),
);
