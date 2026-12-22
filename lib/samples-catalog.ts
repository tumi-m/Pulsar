/**
 * Curated sample connections.
 *
 * MusicBrainz is the only openly-licensed sample graph, but its coverage is
 * thin: plenty of famous, exhaustively documented samples aren't in it. This is
 * a hand-checked set that gets merged with whatever MusicBrainz returns.
 *
 * What belongs here: a sample or interpolation that the record's own credits,
 * its makers or several independent sources name. Songs that merely sound alike
 * do not. (A 2026 audit removed a dozen that did, among them "Say So" from
 * "Good Times", "Alright" from "Get Lucky" and "Day 'n' Nite" from a song it
 * has nothing to do with.) `partial` means replayed or sung again rather than
 * lifted from the master. A connection the makers have never confirmed says so
 * in its note.
 *
 * Timed connections live in ./sample100 and are merged in below.
 */

import { TIMED_SAMPLES } from "./sample100";
import { lookupKey, sameArtist, sameSong } from "./samples-match";
import { lookupTiming, type SampleTiming } from "./samples-media";

export interface CatalogSample {
  /** The song that contains the sample. */
  artist: string;
  title: string;
  /** When that song came out. */
  year: string;
  /** The record it takes from. */
  sourceArtist: string;
  sourceTitle: string;
  sourceYear: string;
  /** Replayed or sung again rather than lifted from the original master. */
  partial?: boolean;
  /** What is actually taken, shown verbatim in the UI. */
  note?: string;
}

const CURATED: CatalogSample[] = [
  // ── Kanye West ────────────────────────────────────────────
  { artist: "Kanye West", title: "Through the Wire", year: "2003", sourceArtist: "Chaka Khan", sourceTitle: "Through the Fire", sourceYear: "1984", note: "Her vocal, sped up: the start of chipmunk soul" },
  { artist: "Kanye West", title: "All Falls Down", year: "2004", sourceArtist: "Lauryn Hill", sourceTitle: "Mystery of Iniquity", sourceYear: "2002", partial: true, note: "Sung again by Syleena Johnson after the sample was refused" },
  { artist: "Kanye West", title: "Jesus Walks", year: "2004", sourceArtist: "The ARC Choir", sourceTitle: "Walk with Me", sourceYear: "1997", note: "The choir, chanted under every bar" },
  { artist: "Kanye West", title: "Gold Digger", year: "2005", sourceArtist: "Ray Charles", sourceTitle: "I Got a Woman", sourceYear: "1954", note: "Chopped vocal, with Jamie Foxx singing the intro over again" },
  { artist: "Kanye West", title: "Diamonds from Sierra Leone", year: "2005", sourceArtist: "Shirley Bassey", sourceTitle: "Diamonds Are Forever", sourceYear: "1971", note: "Her chorus, from the Bond theme" },
  { artist: "Kanye West", title: "Touch the Sky", year: "2005", sourceArtist: "Curtis Mayfield", sourceTitle: "Move On Up", sourceYear: "1970", note: "The horns, slowed down" },
  { artist: "Kanye West", title: "Stronger", year: "2007", sourceArtist: "Daft Punk", sourceTitle: "Harder, Better, Faster, Stronger", sourceYear: "2001", note: "The vocoded hook, pitched and looped" },
  { artist: "Kanye West", title: "Good Life", year: "2007", sourceArtist: "Michael Jackson", sourceTitle: "P.Y.T. (Pretty Young Thing)", sourceYear: "1982", note: "The \"na na na\" voices, pitched up" },
  { artist: "Kanye West", title: "Power", year: "2010", sourceArtist: "King Crimson", sourceTitle: "21st Century Schizoid Man", sourceYear: "1969", note: "The title line, sung through distortion" },
  { artist: "Kanye West", title: "Devil in a New Dress", year: "2010", sourceArtist: "Smokey Robinson", sourceTitle: "Will You Love Me Tomorrow", sourceYear: "1973", note: "His voice, cut into the hook" },
  { artist: "Kanye West", title: "Runaway", year: "2010", sourceArtist: "Backyard Heavies", sourceTitle: "Expo 83", sourceYear: "1971", note: "The drums and the shouted \"look at ya\"" },
  { artist: "Jay-Z & Kanye West", title: "Otis", year: "2011", sourceArtist: "Otis Redding", sourceTitle: "Try a Little Tenderness", sourceYear: "1966", note: "The build of the song, cut into a loop" },
  { artist: "Jay-Z & Kanye West", title: "Ni**as in Paris", year: "2011", sourceArtist: "Reverend W.A. Donaldson", sourceTitle: "Baptizing Scene", sourceYear: "1960", note: "A field recording, chopped into the second half" },
  { artist: "Kanye West", title: "Bound 2", year: "2013", sourceArtist: "Ponderosa Twins Plus One", sourceTitle: "Bound", sourceYear: "1971", note: "The falsetto and the strings" },
  { artist: "Kanye West", title: "Blood on the Leaves", year: "2013", sourceArtist: "Nina Simone", sourceTitle: "Strange Fruit", sourceYear: "1965", note: "Her opening lines, pitched up" },
  { artist: "Kanye West", title: "New Slaves", year: "2013", sourceArtist: "Omega", sourceTitle: "Gyöngyhajú lány", sourceYear: "1969", note: "The chorus of a Hungarian rock hit, for the outro" },
  { artist: "Kanye West", title: "Famous", year: "2016", sourceArtist: "Sister Nancy", sourceTitle: "Bam Bam", sourceYear: "1982", note: "Her vocal, chopped into the second half" },
  { artist: "Kanye West", title: "Famous", year: "2016", sourceArtist: "Nina Simone", sourceTitle: "Do What You Gotta Do", sourceYear: "1968", note: "Rihanna sings it first; Simone's own voice closes the song" },
  { artist: "Kanye West", title: "Father Stretch My Hands, Pt. 1", year: "2016", sourceArtist: "Pastor T.L. Barrett", sourceTitle: "Father I Stretch My Hands", sourceYear: "1976", note: "The choir, before the beat drops" },

  // ── Hip-hop, 1979 to 1989 ─────────────────────────────────
  { artist: "Sugarhill Gang", title: "Rapper's Delight", year: "1979", sourceArtist: "Chic", sourceTitle: "Good Times", sourceYear: "1979", partial: true, note: "The bassline and strings, replayed in the studio" },
  { artist: "Sugarhill Gang", title: "Apache", year: "1981", sourceArtist: "The Incredible Bongo Band", sourceTitle: "Apache", sourceYear: "1973", partial: true, note: "Replayed by the Sugar Hill house band" },
  { artist: "Afrika Bambaataa & the Soulsonic Force", title: "Planet Rock", year: "1982", sourceArtist: "Kraftwerk", sourceTitle: "Trans-Europe Express", sourceYear: "1977", partial: true, note: "The melody, played again on synthesiser" },
  { artist: "Afrika Bambaataa & the Soulsonic Force", title: "Planet Rock", year: "1982", sourceArtist: "Kraftwerk", sourceTitle: "Numbers", sourceYear: "1981", partial: true, note: "The drum pattern, programmed again" },
  { artist: "Grandmaster Flash & Melle Mel", title: "White Lines (Don't Don't Do It)", year: "1983", sourceArtist: "Liquid Liquid", sourceTitle: "Cavern", sourceYear: "1983", partial: true, note: "The bassline, replayed and then litigated" },
  { artist: "Run-DMC", title: "Peter Piper", year: "1986", sourceArtist: "Bob James", sourceTitle: "Take Me to the Mardi Gras", sourceYear: "1975", note: "The bells and drums of the intro" },
  { artist: "Eric B. & Rakim", title: "Paid in Full", year: "1987", sourceArtist: "Dennis Edwards", sourceTitle: "Don't Look Any Further", sourceYear: "1984", note: "The bassline" },
  { artist: "Rob Base & DJ E-Z Rock", title: "It Takes Two", year: "1988", sourceArtist: "Lyn Collins", sourceTitle: "Think (About It)", sourceYear: "1972", note: "The hook, the drums and the \"yeah! woo!\"" },
  { artist: "EPMD", title: "You Gots to Chill", year: "1988", sourceArtist: "Zapp", sourceTitle: "More Bounce to the Ounce", sourceYear: "1980", note: "The talkbox groove" },
  { artist: "Tone-Loc", title: "Wild Thing", year: "1988", sourceArtist: "Van Halen", sourceTitle: "Jamie's Cryin'", sourceYear: "1978", note: "The guitar and the drums" },
  { artist: "Beastie Boys", title: "Shadrach", year: "1989", sourceArtist: "Sly & the Family Stone", sourceTitle: "Loose Booty", sourceYear: "1974", note: "The groove, and the three names" },
  { artist: "Public Enemy", title: "Fight the Power", year: "1989", sourceArtist: "James Brown", sourceTitle: "Funky Drummer", sourceYear: "1970", note: "The break, one layer of many" },
  { artist: "De La Soul", title: "Eye Know", year: "1989", sourceArtist: "Steely Dan", sourceTitle: "Peg", sourceYear: "1977", note: "\"I know I'll love you better\"" },
  { artist: "De La Soul", title: "Me, Myself and I", year: "1989", sourceArtist: "Funkadelic", sourceTitle: "(Not Just) Knee Deep", sourceYear: "1979", note: "The groove of the whole record" },
  { artist: "De La Soul", title: "Me, Myself and I", year: "1989", sourceArtist: "Ohio Players", sourceTitle: "Funky Worm", sourceYear: "1972", note: "The whining synthesiser" },
  { artist: "De La Soul", title: "Me, Myself and I", year: "1989", sourceArtist: "Edwin Birdsong", sourceTitle: "Rapper Dapper Snapper", sourceYear: "1980", note: "The synthesiser stabs" },
  { artist: "De La Soul", title: "The Magic Number", year: "1989", sourceArtist: "Bob Dorough", sourceTitle: "Three Is a Magic Number", sourceYear: "1973", note: "The chorus, from Schoolhouse Rock!" },

  // ── Hip-hop, 1990 to 1999 ─────────────────────────────────
  { artist: "Digital Underground", title: "The Humpty Dance", year: "1990", sourceArtist: "Sly & the Family Stone", sourceTitle: "Sing a Simple Song", sourceYear: "1968", note: "One bar of the drums" },
  { artist: "Digital Underground", title: "The Humpty Dance", year: "1990", sourceArtist: "Parliament", sourceTitle: "Let's Play House", sourceYear: "1980", note: "\"Do me, baby\"" },
  { artist: "MC Hammer", title: "U Can't Touch This", year: "1990", sourceArtist: "Rick James", sourceTitle: "Super Freak", sourceYear: "1981", note: "The bassline" },
  { artist: "Vanilla Ice", title: "Ice Ice Baby", year: "1990", sourceArtist: "Queen & David Bowie", sourceTitle: "Under Pressure", sourceYear: "1981", note: "The bassline, uncredited until the lawyers called" },
  { artist: "Naughty by Nature", title: "O.P.P.", year: "1991", sourceArtist: "The Jackson 5", sourceTitle: "ABC", sourceYear: "1970", note: "The piano" },
  { artist: "A Tribe Called Quest", title: "Check the Rhime", year: "1991", sourceArtist: "Minnie Riperton", sourceTitle: "Baby, This Love I Have", sourceYear: "1975", note: "The bassline and guitar" },
  { artist: "A Tribe Called Quest", title: "Check the Rhime", year: "1991", sourceArtist: "Average White Band", sourceTitle: "Love Your Life", sourceYear: "1976", note: "The horns on the chorus" },
  { artist: "House of Pain", title: "Jump Around", year: "1992", sourceArtist: "Junior Walker & the All Stars", sourceTitle: "Shoot Your Shot", sourceYear: "1966", note: "The most likely source of the squeal. The producer has never confirmed it" },
  { artist: "Dr. Dre", title: "Nuthin' but a 'G' Thang", year: "1992", sourceArtist: "Leon Haywood", sourceTitle: "I Want'a Do Something Freaky to You", sourceYear: "1975", note: "The groove and the guitar" },
  { artist: "Pete Rock & CL Smooth", title: "They Reminisce Over You (T.R.O.Y.)", year: "1992", sourceArtist: "Tom Scott", sourceTitle: "Today", sourceYear: "1967", note: "The saxophone line" },
  { artist: "The Pharcyde", title: "Passin' Me By", year: "1992", sourceArtist: "Quincy Jones", sourceTitle: "Summer in the City", sourceYear: "1973", note: "The organ" },
  { artist: "Ice Cube", title: "It Was a Good Day", year: "1993", sourceArtist: "The Isley Brothers", sourceTitle: "Footsteps in the Dark", sourceYear: "1977", note: "The guitar and drums" },
  { artist: "Ice Cube", title: "Check Yo Self (The Message Remix)", year: "1993", sourceArtist: "Grandmaster Flash & the Furious Five", sourceTitle: "The Message", sourceYear: "1982", note: "The synthesiser riff" },
  { artist: "Snoop Dogg", title: "Who Am I (What's My Name)?", year: "1993", sourceArtist: "George Clinton", sourceTitle: "Atomic Dog", sourceYear: "1982", note: "The groove and the barking" },
  { artist: "Snoop Dogg", title: "Gin and Juice", year: "1993", sourceArtist: "George McCrae", sourceTitle: "I Get Lifted", sourceYear: "1974", note: "The bass and drums" },
  { artist: "Snoop Dogg", title: "Gin and Juice", year: "1993", sourceArtist: "Slave", sourceTitle: "Watching You", sourceYear: "1980", partial: true, note: "The melody of the hook" },
  { artist: "Nas", title: "N.Y. State of Mind", year: "1994", sourceArtist: "Joe Chambers", sourceTitle: "Mind Rain", sourceYear: "1978", note: "The low piano" },
  { artist: "Nas", title: "N.Y. State of Mind", year: "1994", sourceArtist: "Donald Byrd", sourceTitle: "Flight Time", sourceYear: "1973", note: "The guitar in the intro" },
  { artist: "Nas", title: "The World Is Yours", year: "1994", sourceArtist: "Ahmad Jamal", sourceTitle: "I Love Music", sourceYear: "1970", note: "A few bars of piano, from the middle of a long improvisation" },
  { artist: "Nas", title: "It Ain't Hard to Tell", year: "1994", sourceArtist: "Michael Jackson", sourceTitle: "Human Nature", sourceYear: "1982", note: "The synthesisers and the sighing voices" },
  { artist: "Warren G", title: "Regulate", year: "1994", sourceArtist: "Michael McDonald", sourceTitle: "I Keep Forgettin' (Every Time You're Near)", sourceYear: "1982", note: "The keys and bass" },
  { artist: "The Notorious B.I.G.", title: "Juicy", year: "1994", sourceArtist: "Mtume", sourceTitle: "Juicy Fruit", sourceYear: "1983", note: "The drums and the bassline" },
  { artist: "The Notorious B.I.G.", title: "Big Poppa", year: "1994", sourceArtist: "The Isley Brothers", sourceTitle: "Between the Sheets", sourceYear: "1983", note: "The synthesiser melody" },
  { artist: "Mobb Deep", title: "Shook Ones, Pt. II", year: "1995", sourceArtist: "Herbie Hancock", sourceTitle: "Jessica", sourceYear: "1969", note: "A few piano notes, slowed until nobody recognised them for sixteen years" },
  { artist: "Coolio", title: "Gangsta's Paradise", year: "1995", sourceArtist: "Stevie Wonder", sourceTitle: "Pastime Paradise", sourceYear: "1976", note: "The strings and the choir" },
  { artist: "Montell Jordan", title: "This Is How We Do It", year: "1995", sourceArtist: "Slick Rick", sourceTitle: "Children's Story", sourceYear: "1988", note: "The bassline and drums" },
  { artist: "Luniz", title: "I Got 5 on It", year: "1995", sourceArtist: "Club Nouveau", sourceTitle: "Why You Treat Me So Bad", sourceYear: "1986", note: "The synthesiser riff" },
  { artist: "The Pharcyde", title: "Runnin'", year: "1995", sourceArtist: "Stan Getz & Luiz Bonfá", sourceTitle: "Saudade Vem Correndo", sourceYear: "1963", note: "The nylon-string guitar" },
  { artist: "2Pac", title: "California Love", year: "1995", sourceArtist: "Joe Cocker", sourceTitle: "Woman to Woman", sourceYear: "1972", note: "The piano and horn riff" },
  { artist: "Busta Rhymes", title: "Woo Hah!! Got You All in Check", year: "1996", sourceArtist: "Galt MacDermot", sourceTitle: "Space", sourceYear: "1969", note: "The bass and piano" },
  { artist: "Ghostface Killah", title: "Daytona 500", year: "1996", sourceArtist: "Bob James", sourceTitle: "Nautilus", sourceYear: "1974", note: "The keys and drums" },
  { artist: "The Fugees", title: "Ready or Not", year: "1996", sourceArtist: "Enya", sourceTitle: "Boadicea", sourceYear: "1987", note: "The humming, used before anyone asked her" },
  { artist: "The Fugees", title: "Ready or Not", year: "1996", sourceArtist: "The Delfonics", sourceTitle: "Ready or Not Here I Come (Can't Hide from Love)", sourceYear: "1968", partial: true, note: "The chorus, sung again" },
  { artist: "The Notorious B.I.G.", title: "Hypnotize", year: "1997", sourceArtist: "Herb Alpert", sourceTitle: "Rise", sourceYear: "1979", note: "The bassline and guitar" },
  { artist: "The Notorious B.I.G.", title: "Mo Money Mo Problems", year: "1997", sourceArtist: "Diana Ross", sourceTitle: "I'm Coming Out", sourceYear: "1980", note: "The guitar and the chorus" },
  { artist: "Puff Daddy & Faith Evans", title: "I'll Be Missing You", year: "1997", sourceArtist: "The Police", sourceTitle: "Every Breath You Take", sourceYear: "1983", note: "The guitar figure, with the chorus sung again" },
  { artist: "2Pac", title: "Do for Love", year: "1997", sourceArtist: "Bobby Caldwell", sourceTitle: "What You Won't Do for Love", sourceYear: "1978", note: "The groove and the horns" },
  { artist: "Will Smith", title: "Men in Black", year: "1997", sourceArtist: "Patrice Rushen", sourceTitle: "Forget Me Nots", sourceYear: "1982", note: "The groove, with the chorus rewritten" },
  { artist: "2Pac", title: "Changes", year: "1998", sourceArtist: "Bruce Hornsby & the Range", sourceTitle: "The Way It Is", sourceYear: "1986", note: "The piano, and the chorus rewritten" },
  { artist: "Jay-Z", title: "Hard Knock Life (Ghetto Anthem)", year: "1998", sourceArtist: "Original Broadway Cast of Annie", sourceTitle: "It's the Hard-Knock Life", sourceYear: "1977", note: "The children's chorus" },
  { artist: "Lauryn Hill", title: "Lost Ones", year: "1998", sourceArtist: "Sister Nancy", sourceTitle: "Bam Bam", sourceYear: "1982", partial: true, note: "The melody of the hook, sung again" },
  { artist: "Busta Rhymes", title: "Gimme Some More", year: "1998", sourceArtist: "Bernard Herrmann", sourceTitle: "Prelude (from Psycho)", sourceYear: "1960", note: "The strings" },
  { artist: "Eminem", title: "My Name Is", year: "1999", sourceArtist: "Labi Siffre", sourceTitle: "I Got The...", sourceYear: "1975", note: "The bass and the electric piano" },

  // ── Hip-hop, 2000 on ──────────────────────────────────────
  { artist: "Jay-Z", title: "Izzo (H.O.V.A.)", year: "2001", sourceArtist: "The Jackson 5", sourceTitle: "I Want You Back", sourceYear: "1969", note: "The guitar and piano, chopped" },
  { artist: "Nas", title: "Made You Look", year: "2002", sourceArtist: "The Incredible Bongo Band", sourceTitle: "Apache", sourceYear: "1973", note: "The drums and guitar, slowed right down" },
  { artist: "Mario Winans", title: "I Don't Wanna Know", year: "2004", sourceArtist: "Enya", sourceTitle: "Boadicea", sourceYear: "1987", note: "The humming, by way of the Fugees" },
  { artist: "Missy Elliott", title: "Lose Control", year: "2005", sourceArtist: "Cybotron", sourceTitle: "Clear", sourceYear: "1983", note: "The electro sequence" },
  { artist: "J Dilla", title: "Workinonit", year: "2006", sourceArtist: "10cc", sourceTitle: "The Worst Band in the World", sourceYear: "1974", note: "The guitar and the voices" },
  { artist: "J Dilla", title: "Don't Cry", year: "2006", sourceArtist: "The Escorts", sourceTitle: "I Can't Stand (To See You Cry)", sourceYear: "1974", note: "The whole song, taken apart" },
  { artist: "M.I.A.", title: "Paper Planes", year: "2007", sourceArtist: "The Clash", sourceTitle: "Straight to Hell", sourceYear: "1982", note: "The guitar" },
  { artist: "Jay-Z", title: "Empire State of Mind", year: "2009", sourceArtist: "The Moments", sourceTitle: "Love on a Two-Way Street", sourceYear: "1970", note: "The piano" },
  { artist: "Kendrick Lamar", title: "Money Trees", year: "2012", sourceArtist: "Beach House", sourceTitle: "Silver Soul", sourceYear: "2010", note: "The guitar, played backwards" },
  { artist: "Kendrick Lamar", title: "i", year: "2014", sourceArtist: "The Isley Brothers", sourceTitle: "That Lady, Pts. 1 & 2", sourceYear: "1973", note: "The guitar line, with Ronald Isley's blessing" },
  { artist: "Kendrick Lamar", title: "King Kunta", year: "2015", sourceArtist: "James Brown", sourceTitle: "The Payback", sourceYear: "1973", partial: true, note: "A line of the lyric, credited" },
  { artist: "Kendrick Lamar", title: "Wesley's Theory", year: "2015", sourceArtist: "Boris Gardiner", sourceTitle: "Every N****r Is a Star", sourceYear: "1973", note: "The opening seconds, whole" },
  { artist: "Drake", title: "Hotline Bling", year: "2015", sourceArtist: "Timmy Thomas", sourceTitle: "Why Can't We Live Together", sourceYear: "1972", note: "The organ and the drum machine" },
  { artist: "Cardi B", title: "Bodak Yellow", year: "2017", sourceArtist: "Kodak Black", sourceTitle: "No Flockin", sourceYear: "2014", partial: true, note: "The flow, credited" },
  { artist: "Drake", title: "Nice for What", year: "2018", sourceArtist: "Lauryn Hill", sourceTitle: "Ex-Factor", sourceYear: "1998", note: "The chorus, sped up" },
  { artist: "Travis Scott", title: "SICKO MODE", year: "2018", sourceArtist: "The Notorious B.I.G.", sourceTitle: "Gimme the Loot", sourceYear: "1994", note: "\"Gimme the loot!\"" },
  { artist: "Lil Nas X", title: "Old Town Road", year: "2018", sourceArtist: "Nine Inch Nails", sourceTitle: "34 Ghosts IV", sourceYear: "2008", note: "The banjo" },

  // ── Soul, R&B and pop ─────────────────────────────────────
  { artist: "Mary J. Blige", title: "Real Love", year: "1992", sourceArtist: "Audio Two", sourceTitle: "Top Billin'", sourceYear: "1987", note: "The drums" },
  { artist: "Mary J. Blige", title: "Real Love (Hip Hop Mix)", year: "1992", sourceArtist: "Betty Wright", sourceTitle: "Clean Up Woman", sourceYear: "1971", note: "The guitar, on the remix with Biggie" },
  { artist: "En Vogue", title: "My Lovin' (You're Never Gonna Get It)", year: "1992", sourceArtist: "James Brown", sourceTitle: "The Payback", sourceYear: "1973", note: "The guitar" },
  { artist: "SWV", title: "Right Here (Human Nature Remix)", year: "1993", sourceArtist: "Michael Jackson", sourceTitle: "Human Nature", sourceYear: "1982", note: "The synthesisers" },
  { artist: "Mariah Carey", title: "Fantasy", year: "1995", sourceArtist: "Tom Tom Club", sourceTitle: "Genius of Love", sourceYear: "1981", note: "The groove, kept almost whole" },
  { artist: "The Verve", title: "Bitter Sweet Symphony", year: "1997", sourceArtist: "Andrew Oldham Orchestra", sourceTitle: "The Last Time", sourceYear: "1965", note: "The strings. It cost the band the royalties until 2019" },
  { artist: "Oasis", title: "D'You Know What I Mean?", year: "1997", sourceArtist: "N.W.A", sourceTitle: "Straight Outta Compton", sourceYear: "1988", note: "The drums, so the Amen break at second hand" },
  { artist: "Alicia Keys", title: "Fallin'", year: "2001", sourceArtist: "James Brown", sourceTitle: "It's a Man's Man's Man's World", sourceYear: "1966", note: "The piano figure underneath" },
  { artist: "Destiny's Child", title: "Bootylicious", year: "2001", sourceArtist: "Stevie Nicks", sourceTitle: "Edge of Seventeen", sourceYear: "1981", note: "The guitar" },
  { artist: "Beyoncé", title: "Crazy in Love", year: "2003", sourceArtist: "The Chi-Lites", sourceTitle: "Are You My Woman (Tell Me So)", sourceYear: "1970", note: "The horns" },
  { artist: "Madonna", title: "Hung Up", year: "2005", sourceArtist: "ABBA", sourceTitle: "Gimme! Gimme! Gimme! (A Man After Midnight)", sourceYear: "1979", note: "The synthesiser line, one of the few ABBA has allowed" },
  { artist: "Rihanna", title: "Don't Stop the Music", year: "2007", sourceArtist: "Michael Jackson", sourceTitle: "Wanna Be Startin' Somethin'", sourceYear: "1982", note: "The \"mama-say, mama-sa\" chant" },
  { artist: "Gotye", title: "Somebody That I Used to Know", year: "2011", sourceArtist: "Luiz Bonfá", sourceTitle: "Seville", sourceYear: "1967", note: "The two-note guitar figure" },
  { artist: "The Weeknd", title: "Often", year: "2014", sourceArtist: "Nükhet Duru", sourceTitle: "Ben Sana Vurgunum", sourceYear: "1978", note: "The Turkish vocal that opens the song" },
  { artist: "Ariana Grande", title: "7 rings", year: "2019", sourceArtist: "Rodgers & Hammerstein", sourceTitle: "My Favorite Things", sourceYear: "1959", partial: true, note: "The melody of the verse" },
  { artist: "Dua Lipa", title: "Break My Heart", year: "2020", sourceArtist: "INXS", sourceTitle: "Need You Tonight", sourceYear: "1987", partial: true, note: "The guitar riff" },
  { artist: "Beyoncé", title: "BREAK MY SOUL", year: "2022", sourceArtist: "Robin S.", sourceTitle: "Show Me Love", sourceYear: "1990", partial: true, note: "The organ bassline" },
  { artist: "Beyoncé", title: "BREAK MY SOUL", year: "2022", sourceArtist: "Big Freedia", sourceTitle: "Explode", sourceYear: "2014", note: "\"Release ya wiggle\"" },

  // ── House, electronic, rave ───────────────────────────────
  { artist: "DNA", title: "Tom's Diner", year: "1990", sourceArtist: "Suzanne Vega", sourceTitle: "Tom's Diner", sourceYear: "1987", note: "The whole a cappella, over a new beat" },
  { artist: "The Prodigy", title: "Firestarter", year: "1996", sourceArtist: "Art of Noise", sourceTitle: "Close (to the Edit)", sourceYear: "1984", note: "The \"hey, hey, hey\"" },
  { artist: "The Prodigy", title: "Firestarter", year: "1996", sourceArtist: "The Breeders", sourceTitle: "S.O.S.", sourceYear: "1993", note: "The guitar" },
  { artist: "The Prodigy", title: "Smack My Bitch Up", year: "1997", sourceArtist: "Ultramagnetic MCs", sourceTitle: "Give the Drummer Some", sourceYear: "1988", note: "The title line" },
  { artist: "Stardust", title: "Music Sounds Better with You", year: "1998", sourceArtist: "Chaka Khan", sourceTitle: "Fate", sourceYear: "1981", note: "The guitar, filtered" },
  { artist: "Fatboy Slim", title: "Praise You", year: "1998", sourceArtist: "Camille Yarbrough", sourceTitle: "Take Yo' Praise", sourceYear: "1975", note: "Her voice and the piano" },
  { artist: "Moby", title: "Natural Blues", year: "1999", sourceArtist: "Vera Hall", sourceTitle: "Trouble So Hard", sourceYear: "1937", note: "Her voice, from a field recording" },
  { artist: "Daft Punk", title: "One More Time", year: "2000", sourceArtist: "Eddie Johns", sourceTitle: "More Spell on You", sourceYear: "1979", note: "The horns, cut and reordered" },
  { artist: "Modjo", title: "Lady (Hear Me Tonight)", year: "2000", sourceArtist: "Chic", sourceTitle: "Soup for One", sourceYear: "1982", note: "The guitar" },
  { artist: "The Avalanches", title: "Since I Left You", year: "2000", sourceArtist: "The Main Attraction", sourceTitle: "Everyday", sourceYear: "1968", note: "The chorus, from \"since I met you\"" },
  { artist: "Daft Punk", title: "Harder, Better, Faster, Stronger", year: "2001", sourceArtist: "Edwin Birdsong", sourceTitle: "Cola Bottle Baby", sourceYear: "1979", note: "The keyboard riff" },
  { artist: "The Chemical Brothers", title: "Galvanize", year: "2004", sourceArtist: "Najat Aatabou", sourceTitle: "Hadi Kedba Bayna", sourceYear: "1992", note: "The strings" },
  { artist: "Daft Punk", title: "Robot Rock", year: "2005", sourceArtist: "Breakwater", sourceTitle: "Release the Beast", sourceYear: "1980", note: "The guitar and synthesiser riff" },
  { artist: "Skrillex", title: "Scary Monsters and Nice Sprites", year: "2010", sourceArtist: "Speedstackinggirl", sourceTitle: "Speed stacking video", sourceYear: "2008", note: "\"Yes! Oh my gosh!\"" },
  { artist: "Avicii", title: "Levels", year: "2011", sourceArtist: "Etta James", sourceTitle: "Something's Got a Hold on Me", sourceYear: "1962", note: "Her opening line" },
  { artist: "Flo Rida", title: "Good Feeling", year: "2011", sourceArtist: "Etta James", sourceTitle: "Something's Got a Hold on Me", sourceYear: "1962", note: "The same line, by way of Avicii" },
  { artist: "Jamie xx", title: "I Know There's Gonna Be (Good Times)", year: "2015", sourceArtist: "The Persuasions", sourceTitle: "Good Times", sourceYear: "1972", note: "The a cappella chorus" },
];

/** song > source, the identity of one connection however it is spelled. */
const edgeKey = (e: CatalogSample) =>
  `${lookupKey(e.artist, e.title)}>${lookupKey(e.sourceArtist, e.sourceTitle)}`;

/** The curated set, then the timed ones it doesn't already have. */
export const SAMPLE_CATALOG: CatalogSample[] = (() => {
  const seen = new Set(CURATED.map(edgeKey));
  return [...CURATED, ...TIMED_SAMPLES.filter((t) => !seen.has(edgeKey(t)))];
})();

export interface CatalogHit {
  role: "samples" | "sampledBy";
  title: string;
  artist: string;
  year: string | null;
  partial: boolean;
  note?: string;
  timing: SampleTiming | null;
}

/**
 * Everything the catalogue knows about one track, in both directions: what it
 * samples, and which records sampled it.
 */
export function lookupCatalog(artist: string, title: string): CatalogHit[] {
  const out: CatalogHit[] = [];
  const timingOf = (e: CatalogSample) =>
    lookupTiming(e.artist, e.title, e.sourceArtist, e.sourceTitle);
  for (const e of SAMPLE_CATALOG) {
    if (sameArtist(e.artist, artist) && sameSong(e.title, title)) {
      out.push({
        role: "samples",
        title: e.sourceTitle,
        artist: e.sourceArtist,
        year: e.sourceYear,
        partial: Boolean(e.partial),
        note: e.note,
        timing: timingOf(e),
      });
    }
    if (sameArtist(e.sourceArtist, artist) && sameSong(e.sourceTitle, title)) {
      out.push({
        role: "sampledBy",
        title: e.title,
        artist: e.artist,
        year: e.year,
        partial: Boolean(e.partial),
        note: e.note,
        timing: timingOf(e),
      });
    }
  }
  return out;
}

/** One row of the "most sampled" leaderboard. */
export interface LeaderRow {
  artist: string;
  title: string;
  year: string | null;
  /** How many catalog entries lift from this record. */
  count: number;
  /** The songs that took from it (most recent first is not knowable — catalog order). */
  takers: { artist: string; title: string }[];
}

/**
 * The "most sampled" leaderboard, computed from the curated catalog. This is
 * the classic crate-digger view: which records keep getting lifted from.
 */
export function mostSampledSources(limit = 12): LeaderRow[] {
  const map = new Map<string, LeaderRow>();
  for (const c of SAMPLE_CATALOG) {
    const key = lookupKey(c.sourceArtist, c.sourceTitle);
    const row = map.get(key) ?? {
      artist: c.sourceArtist,
      title: c.sourceTitle,
      year: c.sourceYear,
      count: 0,
      takers: [] as { artist: string; title: string }[],
    };
    row.count += 1;
    row.takers.push({ artist: c.artist, title: c.title });
    map.set(key, row);
  }
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || a.artist.localeCompare(b.artist))
    .slice(0, limit);
}

/** Distinct songs in the catalog that contain samples — the curated picks. */
export function catalogSamplers(limit = 12): { artist: string; title: string; sources: number }[] {
  const map = new Map<string, { artist: string; title: string; sources: number }>();
  for (const c of SAMPLE_CATALOG) {
    const key = lookupKey(c.artist, c.title);
    const row = map.get(key) ?? { artist: c.artist, title: c.title, sources: 0 };
    row.sources += 1;
    map.set(key, row);
  }
  return Array.from(map.values())
    .sort((a, b) => b.sources - a.sources)
    .slice(0, limit);
}
