/**
 * Known answers: records and songs whose facts nobody disputes, chosen because
 * they are easy to get wrong. One-word names that are inside other names, two
 * songs with one title, sequels, self-titled records, titles that are all signs,
 * covers more famous than the original, and things that don't exist.
 *
 * `agent/known.ts` asks the catalogues about each and keeps what they say;
 * `test/known.test.ts` has Pulsar choose from that, and marks it.
 */
export interface Known {
  kind: "song" | "album" | "none";
  artist: string;
  title: string;
  /** When it first came out. */
  year?: number;
}

const list = (kind: Known["kind"], rows: string): Known[] =>
  rows
    .trim()
    .split("\n")
    .map((row) => {
      const [artist, title, year] = row.split("|").map((x) => x.trim());
      return { kind, artist, title, ...(year ? { year: Number(year) } : {}) };
    });

export const SONGS = list(
  "song",
  `
Adele|Hello|2015
Lionel Richie|Hello|1983
ABBA|Dancing Queen|1976
ABBA|Waterloo|1974
Nas|One Love|1994
Nas|The World Is Yours|1994
Air|All I Need|1998
Air|La Femme d'Argent|1998
Queen|Bohemian Rhapsody|1975
Queen|Love of My Life|1975
Prince|Kiss|1986
Prince|1999|1982
Sia|Chandelier|2014
Eve|Let Me Blow Ya Mind|2001
M.I.A.|Paper Planes|2007
U2|One|1991
Metallica|One|1988
Yes|Roundabout|1971
Can|Vitamin C|1972
Kanye West|Bound 2|2013
Kanye West|Power|2010
Kendrick Lamar|i|2014
Kendrick Lamar|Alright|2015
Supergrass|Alright|1995
Radiohead|Creep|1992
TLC|Creep|1994
Gnarls Barkley|Crazy|2006
Aerosmith|Crazy|1993
Seal|Crazy|1990
Patsy Cline|Crazy|1961
Nine Inch Nails|Closer|1994
The Chainsmokers|Closer|2016
Ne-Yo|Closer|2008
Michael Bublé|Home|2005
Daughtry|Home|2006
Beyoncé|Halo|2008
Beyoncé|Crazy in Love|2003
Jay-Z|Empire State of Mind|2009
Nirvana|Smells Like Teen Spirit|1991
Tori Amos|Smells Like Teen Spirit|1992
Johnny Cash|Hurt|2002
Nine Inch Nails|Hurt|1994
Christina Aguilera|Hurt|2006
Whitney Houston|I Will Always Love You|1992
Dolly Parton|I Will Always Love You|1974
Jeff Buckley|Hallelujah|1994
Leonard Cohen|Hallelujah|1984
Otis Redding|Respect|1965
Aretha Franklin|Respect|1967
Tyla|Water|2023
Burna Boy|Last Last|2022
Rema|Calm Down|2022
Brenda Fassie|Vulindlela|1997
Miriam Makeba|Pata Pata|1967
Master KG|Jerusalema|2019
Fela Kuti|Zombie|1976
Mafikizolo|Ndihamba Nawe|2003
PSY|Gangnam Style|2012
BTS|봄날|2017
Rosalía|Malamente|2018
Daddy Yankee|Gasolina|2004
a-ha|Take On Me|1984
Toto|Africa|1982
Taylor Swift|Love Story|2008
Taylor Swift|Love Story (Taylor's Version)|2021
Taylor Swift|Shake It Off|2014
Daft Punk|One More Time|2000
Daft Punk|Harder, Better, Faster, Stronger|2001
The Notorious B.I.G.|Juicy|1994
The Notorious B.I.G.|Hypnotize|1997
2Pac|Changes|1998
OutKast|Hey Ya!|2003
OutKast|Ms. Jackson|2000
Lauryn Hill|Doo Wop (That Thing)|1998
Fugees|Killing Me Softly With His Song|1996
Roberta Flack|Killing Me Softly With His Song|1973
Derek and the Dominos|Layla|1970
Pink Floyd|Money|1973
Pink Floyd|Another Brick in the Wall, Pt. 2|1979
Led Zeppelin|Stairway to Heaven|1971
Black Sabbath|Paranoid|1970
Black Sabbath|Black Sabbath|1970
Bob Marley & The Wailers|Could You Be Loved|1980
David Bowie|Heroes|1977
David Bowie|Space Oddity|1969
Michael Jackson|Billie Jean|1982
Michael Jackson|Bad|1987
Gotye|Somebody That I Used to Know|2011
Blur|Song 2|1997
Beck|Loser|1993
Sigur Rós|Hoppípolla|2005
Portishead|Glory Box|1994
Massive Attack|Teardrop|1998
Chic|Good Times|1979
Sugarhill Gang|Rapper's Delight|1979
The Winstons|Amen, Brother|1969
James Brown|Funky Drummer|1970
Dr. Dre|Still D.R.E.|1999
blink-182|All the Small Things|1999
P!nk|So What|2008
AC/DC|Back in Black|1980
Nena|99 Luftballons|1983
The Cure|Lullaby|1989
Marvin Gaye|What's Going On|1971
4 Non Blondes|What's Up?|1992
Kirk Franklin|I Smile|2011
The Police|Every Breath You Take|1983
Eurythmics|Sweet Dreams (Are Made of This)|1983
R.E.M.|Losing My Religion|1991
The The|This Is the Day|1983
Mos Def|Ms. Fat Booty|1999
`
);

export const ALBUMS = list(
  "album",
  `
Radiohead|OK Computer|1997
Radiohead|Kid A|2000
Kanye West|Donda|2021
Kanye West|The College Dropout|2004
Led Zeppelin|Led Zeppelin|1969
Led Zeppelin|Led Zeppelin II|1969
Metallica|Metallica|1991
Black Sabbath|Black Sabbath|1970
Black Sabbath|Paranoid|1970
Blur|Blur|1997
Adele|21|2011
Adele|25|2015
Adele|19|2008
Taylor Swift|1989|2014
Taylor Swift|1989 (Taylor's Version)|2023
Taylor Swift|Fearless|2008
Ed Sheeran|÷|2017
Ed Sheeran|x|2014
Sigur Rós|( )|2002
Oasis|(What's the Story) Morning Glory?|1995
Oasis|Morning Glory|1995
Nirvana|Nevermind|1991
Nirvana|MTV Unplugged in New York|1994
Michael Jackson|Thriller|1982
Michael Jackson|Bad|1987
Guns N' Roses|Use Your Illusion I|1991
Guns N' Roses|Use Your Illusion II|1991
Nas|Illmatic|1994
Nas|Stillmatic|2001
Kendrick Lamar|DAMN.|2017
Kendrick Lamar|good kid, m.A.A.d city|2012
Kendrick Lamar|untitled unmastered.|2016
Lauryn Hill|The Miseducation of Lauryn Hill|1998
Fleetwood Mac|Rumours|1977
Fleetwood Mac|Fleetwood Mac|1975
The Beatles|The Beatles|1968
The Beatles|Abbey Road|1969
The Beatles|Revolver|1966
Miles Davis|Kind of Blue|1959
Miles Davis|Bitches Brew|1970
John Coltrane|A Love Supreme|1965
Portishead|Dummy|1994
Portishead|Portishead|1997
Air|Moon Safari|1998
Daft Punk|Discovery|2001
J Dilla|Donuts|2006
Burial|Untrue|2007
Aphex Twin|Selected Ambient Works 85-92|1992
Aphex Twin|Selected Ambient Works Volume II|1994
Björk|Homogenic|1997
Kate Bush|Hounds of Love|1985
Prince|1999|1982
Prince|Sign o' the Times|1987
Prince & The Revolution|Purple Rain|1984
Bob Marley & The Wailers|Legend|1984
Burna Boy|African Giant|2019
Tyla|TYLA|2024
Black Coffee|Subconsciously|2021
宇多田ヒカル|First Love|1999
Utada Hikaru|First Love|1999
Frank Ocean|Blonde|2016
Frank Ocean|channel ORANGE|2012
Beyoncé|Lemonade|2016
Beyoncé|BEYONCÉ|2013
Rihanna|ANTI|2016
D'Angelo|Voodoo|2000
Erykah Badu|Baduizm|1997
Amy Winehouse|Back to Black|2006
MF DOOM|MM..FOOD|2004
Madvillain|Madvillainy|2004
Wu-Tang Clan|Enter the Wu-Tang (36 Chambers)|1993
Arcade Fire|Funeral|2004
Joy Division|Unknown Pleasures|1979
The Velvet Underground & Nico|The Velvet Underground & Nico|1967
Jimi Hendrix|Are You Experienced|1967
Massive Attack|Mezzanine|1998
Tame Impala|Currents|2015
Childish Gambino|Awaken, My Love!|2016
OutKast|Speakerboxxx/The Love Below|2003
Fugees|The Score|1996
A Tribe Called Quest|The Low End Theory|1991
DJ Shadow|Endtroducing.....|1996
Simon & Garfunkel|Bridge Over Troubled Water|1970
Earth, Wind & Fire|That's the Way of the World|1975
The Cure|Disintegration|1989
Kirk Franklin|Hero|2005
Hugh Masekela|Hope|1994
Yes|Fragile|1971
Can|Tago Mago|1971
Eve|Scorpion|2001
Seal|Seal|1991
Weezer|Pinkerton|1996
Green Day|Dookie|1994
Dr. Dre|2001|1999
Eminem|The Eminem Show|2002
Jay-Z|The Blueprint|2001
Jay-Z|The Blueprint 3|2009
Sade|Diamond Life|1984
`
);

/** Nobody made these. The only right answer is none. */
export const NONE = list(
  "none",
  `
Adele|26
Nas|Illmatic 3
ABBA|Paranoid
Black Sabbath|Dancing Queen
Radiohead|OK Computer 2
Portishead|Dummy 2
Jonas Brothers|Illmatic
Miles Davis|Nevermind
Queen|Umbrella
The Beatles|Thriller
Prince|Rumours
Air|Abbey Road
Yes|Blonde
Eve|OK Computer
Sia|Back in Black
Can|Moon Safari
Zzyxq Plinth|Borrowed Rooms
Nina Simone|Planet Rock
Kendrick Lamar|DAMN. 2
Metallica|Dancing Queen
Eminem|Vulindlela
Seal|Paper Planes
`
);

export const KNOWN: Known[] = [...SONGS, ...ALBUMS, ...NONE];
