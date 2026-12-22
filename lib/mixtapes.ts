/**
 * Pulsar's own playlists, made like tapes: twelve songs, two sides, in an order
 * somebody thought about. Songs are named, not linked: the player, the covers
 * and the export each find them by artist and title, so a tape works with no
 * service connected and on every one that is.
 *
 * One song a line: artist | title | year | what to know about it, if anything.
 * The years are the recording's first release. A note is only there when it is
 * a fact worth having, and one that can be looked up.
 */
import { namedRecord } from "@/lib/clips/feed";
import type { Release } from "@/lib/types";

export interface Song extends Release {
  note?: string;
}
export interface Mixtape {
  slug: string;
  title: string;
  /** Who, where or when it is for, in one line. */
  line: string;
  /** Picks the picture on its label. */
  genre: string;
  plastic: string;
  songs: Song[];
}

const tape = (slug: string, title: string, line: string, genre: string, plastic: string, list: string): Mixtape => ({
  slug,
  title,
  line,
  genre,
  plastic,
  songs: list
    .trim()
    .split("\n")
    .map((row) => {
      const [artist, name, year, note] = row.split("|").map((x) => x.trim());
      return { ...namedRecord(artist, name, year), ...(note && { note }) };
    }),
});

export const MIXTAPES: readonly Mixtape[] = [
  tape("three-in-the-morning", "Three in the morning", "Streetlights through the blinds. Nobody is calling now.", "Trip-Hop", "#8f86d8", `
Massive Attack | Teardrop | 1998 | Elizabeth Fraser of Cocteau Twins sings it.
Portishead | Roads | 1994
Air | La femme d'argent | 1998
Sade | Cherish the Day | 1992
Mazzy Star | Fade Into You | 1993
Burial | Archangel | 2007
Zero 7 | In the Waiting Line | 2001
Cocteau Twins | Cherry-Coloured Funk | 1990
Frank Ocean | Nights | 2016
Björk | Unravel | 1997
Radiohead | Nude | 2007
Boards of Canada | Dayvan Cowboy | 2005`),
  tape("cassette-weather", "Cassette weather", "Guitars with the edges worn off, for days that never get properly light.", "Dream Pop", "#f1b7a4", `
The Jesus and Mary Chain | Just Like Honey | 1985 | It opens with the drum beat of Be My Baby.
Slowdive | Alison | 1993
My Bloody Valentine | When You Sleep | 1991
Cocteau Twins | Heaven or Las Vegas | 1990
Galaxie 500 | Tugboat | 1988
Lush | Sweetness and Light | 1990
Beach House | Space Song | 2015
The Sundays | Here's Where the Story Ends | 1990
Mazzy Star | Halah | 1990
Alvvays | Archie, Marry Me | 2014
M83 | We Own the Sky | 2008
Ride | Vapour Trail | 1990`),
  tape("tokyo-after-rain", "Tokyo after rain", "Neon in the puddles: city pop, and what grew up around it.", "City Pop", "#6fb6b8", `
Tatsuro Yamashita | Sparkle | 1982
Mariya Takeuchi | Plastic Love | 1984 | Produced by Tatsuro Yamashita, her husband, who opens this side.
Miki Matsubara | Mayonaka no Door / Stay With Me | 1979
Anri | Last Summer Whisper | 1982
Meiko Nakahara | Fantasy | 1982
Casiopea | Asayake | 1979
Tomoko Aran | Midnight Pretenders | 1983
Taeko Ohnuki | 4:00 A.M. | 1978
Minako Yoshida | Town | 1981
Yellow Magic Orchestra | Firecracker | 1978 | A Martin Denny exotica tune, rebuilt on synthesisers.
Hiroshi Yoshimura | Blink | 1982
Ryuichi Sakamoto | Merry Christmas Mr. Lawrence | 1983 | From a film he also acts in, opposite David Bowie.`),
  tape("where-the-breaks-came-from", "Where the breaks came from", "Twelve records that half of hip-hop was built out of.", "Soul / Funk", "#e0a458", `
The Winstons | Amen, Brother | 1969 | The few seconds of drums in the middle became jungle and drum and bass.
James Brown | Funky Drummer | 1970 | Clyde Stubblefield is the drummer.
Lyn Collins | Think (About It) | 1972
The Incredible Bongo Band | Apache | 1973 | DJ Kool Herc made it the anthem of his Bronx parties.
The Honey Drippers | Impeach the President | 1973
Melvin Bliss | Synthetic Substitution | 1973 | A B-side. Bernard Purdie plays the drums.
David Axelrod | Holy Thursday | 1968
Bob James | Nautilus | 1974
Isaac Hayes | Ike's Rap II | 1971 | Portishead's Glory Box and Tricky's Hell Is Round the Corner both start here.
Skull Snaps | It's a New Day | 1973
Kraftwerk | Trans-Europe Express | 1977 | Afrika Bambaataa turned it into Planet Rock.
Chic | Good Times | 1979 | Its bass line is under Rapper's Delight.`),
  tape("roller-rink", "Roller rink", "Four wheels each, one mirror ball. Hold hands on the bends.", "Disco", "#e58fb0", `
Cheryl Lynn | Got to Be Real | 1978
Shalamar | A Night to Remember | 1982
Patrice Rushen | Forget Me Nots | 1982 | Men in Black and George Michael's Fastlove both borrow it.
Sister Sledge | He's the Greatest Dancer | 1979
Change | The Glow of Love | 1980 | Luther Vandross sings lead, the year before his first solo album.
Earth, Wind & Fire | September | 1978
Zapp | More Bounce to the Ounce | 1980
Evelyn "Champagne" King | Love Come Down | 1982
Chaka Khan | I'm Every Woman | 1978
Kool & The Gang | Get Down on It | 1981
Donna Summer | I Feel Love | 1977 | Giorgio Moroder and Pete Bellotte built it on a Moog.
Daft Punk | Lose Yourself to Dance | 2013`),
  tape("bass-through-the-wall", "Bass through the wall", "Next door is having a party. From Kingston, by way of Bristol and Croydon.", "Reggae", "#7fae7c", `
Toots & The Maytals | Pressure Drop | 1970
Sister Nancy | Bam Bam | 1982
Max Romeo | Chase the Devil | 1976 | The Prodigy's Out of Space comes from it.
Althea & Donna | Uptown Top Ranking | 1977
Augustus Pablo | King Tubby Meets Rockers Uptown | 1976
The Congos | Fisherman | 1977 | Produced by Lee "Scratch" Perry at the Black Ark.
Gregory Isaacs | Night Nurse | 1982
Dawn Penn | You Don't Love Me (No, No, No) | 1994
The Specials | Ghost Town | 1981
Massive Attack | Safe From Harm | 1991 | Built on Billy Cobham's Stratus.
Skream | Midnight Request Line | 2005
Digital Mystikz | Anti War Dub | 2006`),
  tape("kitchen-light", "Kitchen light", "Slow songs for two people and one lamp.", "R&B / Neo-Soul", "#c9736b", `
Al Green | Let's Stay Together | 1971
Sade | By Your Side | 2000
The Isley Brothers | For the Love of You | 1975
Erykah Badu | Next Lifetime | 1997
Marvin Gaye | I Want You | 1976
Minnie Riperton | Inside My Love | 1975
D'Angelo | Untitled (How Does It Feel) | 2000
Lauryn Hill | Nothing Even Matters | 1998 | The other voice is D'Angelo.
Solange | Cranes in the Sky | 2016
SZA | The Weekend | 2017
Frank Ocean | Pink + White | 2016 | Beyoncé sings behind him at the end.
Etta James | At Last | 1960`),
  tape("corner-boombox", "Corner boombox", "Six D batteries and nowhere to be until dinner.", "Hip-Hop / East Coast", "#7a8bd6", `
Digable Planets | Rebirth of Slick (Cool Like Dat) | 1992
A Tribe Called Quest | Electric Relaxation | 1993 | Built on Ronnie Foster's Mystic Brew.
Pete Rock & CL Smooth | They Reminisce Over You (T.R.O.Y.) | 1992 | For Troy Dixon of Heavy D & the Boyz. The saxophone is Tom Scott's.
Souls of Mischief | 93 'til Infinity | 1993
Nas | The World Is Yours | 1994 | Pete Rock made it out of an Ahmad Jamal record.
Eric B. & Rakim | Paid in Full | 1987
The Pharcyde | Runnin' | 1995 | Produced by Jay Dee, who later went by J Dilla.
Lauryn Hill | Doo Wop (That Thing) | 1998
Mobb Deep | Shook Ones, Pt. II | 1995
OutKast | Elevators (Me & You) | 1996
DJ Shadow | Midnight in a Perfect World | 1996
J Dilla | Time: The Donut of the Heart | 2006 | From the album that came out on his thirty-second birthday, three days before he died.`),
  tape("machines-with-feelings", "Machines with feelings", "Drum machines in love, from Düsseldorf to Detroit.", "Electronic", "#8fa7c9", `
Kraftwerk | Computer Love | 1981 | Coldplay took the melody for Talk.
Mr. Fingers | Can You Feel It | 1986
Rhythim Is Rhythim | Strings of Life | 1987 | Derrick May, in Detroit.
Frankie Knuckles | Your Love | 1987 | The voice is Jamie Principle's.
New Order | Blue Monday | 1983
Orbital | Halcyon + On + On | 1993 | The voice is Kirsty Hawkshaw's, turned backwards.
Björk | Hyperballad | 1995
Daft Punk | Something About Us | 2001
LCD Soundsystem | All My Friends | 2007
Robyn | Dancing On My Own | 2010
Caribou | Can't Do Without You | 2014
Aphex Twin | Avril 14th | 2001 | A real piano, played by a computer.`),
  tape("the-long-way-round", "The long way round", "One lap of the planet: Lagos, Havana, São Paulo, Lahore.", "Funk / Afrobeat", "#e9c26a", `
Fela Kuti | Water No Get Enemy | 1975
William Onyeabor | Fantastic Man | 1979
Jorge Ben | Ponta de Lança Africano (Umbabarauma) | 1976 | An ode to a striker who scores goals.
Os Mutantes | A Minha Menina | 1968 | Written by Jorge Ben, one song back.
Miriam Makeba | Pata Pata | 1967
Cesária Évora | Sodade | 1992
Buena Vista Social Club | Chan Chan | 1997 | Compay Segundo wrote it.
Ali Farka Touré | Ai Du | 1994 | With Ry Cooder.
Tinariwen | Cler Achel | 2007
Khaled | Didi | 1992
Asha Bhosle | Dum Maro Dum | 1971
Nusrat Fateh Ali Khan | Mustt Mustt | 1990`),
  tape("rain-on-the-tent", "Rain on the tent", "One voice, close up. Mostly one guitar.", "Folk", "#9fb58f", `
Nick Drake | Pink Moon | 1972 | Recorded over two nights: his voice, a guitar, a few bars of piano.
Joni Mitchell | A Case of You | 1971
Elliott Smith | Between the Bars | 1997
Vashti Bunyan | Diamond Day | 1970
Big Star | Thirteen | 1972
Karen Dalton | Something on Your Mind | 1971
Leonard Cohen | Suzanne | 1967
Simon & Garfunkel | America | 1968
Tracy Chapman | Fast Car | 1988
Bon Iver | Skinny Love | 2007 | Recorded in his father's hunting cabin in Wisconsin.
Sufjan Stevens | Death with Dignity | 2015
Phoebe Bridgers | Motion Sickness | 2017`),
  tape("heads-down", "Heads down", "No words, nothing sudden. For getting one thing finished.", "Ambient", "#e9e0f2", `
Brian Eno | An Ending (Ascent) | 1983 | Written for a film about the Apollo missions.
Tycho | Awake | 2014
Four Tet | She Moves She | 2003
Mort Garson | Plantasia | 1976 | Music for house plants. It was given away with them.
Aphex Twin | Xtal | 1992
Philip Glass | Opening | 1982
Hiroshi Yoshimura | Creek | 1986
Steve Reich | Electric Counterpoint: III. Fast | 1989 | Pat Metheny plays every part. The Orb built Little Fluffy Clouds on it.
Jon Hopkins | Immunity | 2013
Harold Budd & Brian Eno | First Light | 1980
Nils Frahm | Says | 2013
Stars of the Lid | Requiem for Dying Mothers, Pt. 1 | 2001`),
];

export const mixtape = (slug: string): Mixtape | null => MIXTAPES.find((t) => t.slug === slug) ?? null;
export const tapeImage = (slug: string): string => `/tapes/${slug}.avif`;
