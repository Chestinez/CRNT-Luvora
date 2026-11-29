export const fixtureId = number => 'd1500000-0000-4000-8000-' + String(number).padStart(12, '0');
export const personas = [
  ['gaming', 'Kai · gaming and quiet dates'],
  ['outdoors', 'Rin · outdoors and travel'],
  ['communication', 'Jo · relationship communication'],
  ['mixed', 'Mel · cooking and communication'],
  ['new', 'Sam · new to Discovery'],
].map(([key, label], i) => ({ key, label, id: fixtureId(i + 1) }));

const groups = {
  gaming: [
    ['Our first co-op night', 'Taking turns as team leader made a two-player puzzle evening fun for both of us.'],
    ['A tiny tabletop league', 'We met once a week to trade decks, teach rules and play cards in the library.'],
    ['The arcade rematch', 'We took turns choosing cabinets, split the tokens and celebrated each other’s high scores.'],
    ['A quest for two beginners', 'We picked a forgiving video game where we could rescue each other and laugh at our mistakes.'],
    ['A different kind of weekend raid', 'Our guild kept the session short so everyone could join without giving up their Saturday.'],
    ['Making a console night welcoming', 'We offered simple controls and room for people who just wanted to watch the match.'],
  ],
  outdoors: [
    ['Our rainy first hike', 'We packed a dry shirt and shortened the trail when the storm picked up.'],
    ['A sunrise at the reservoir', 'Take the shaded walking loop and pause at the bird hide when you need a breather.'],
    ['We started with the flat route', 'We picked a beginner cycling path and agreed to walk our bikes through the busy section.'],
    ['A map with two routes home', 'An easy coastal trek felt less daunting when we knew where to turn back early.'],
    ['A slow climb before breakfast', 'On a forest hill we chose a pace that let us chat, stopped at the lookout, and shared a snack.'],
    ['Birdwatching with borrowed binoculars', 'We took the wetland boardwalk and tried to spot three birds before the path became crowded.'],
  ],
  communication: [
    ['How we stopped interrupting', 'During a disagreement we each summarised the other’s point before answering.'],
    ['A check-in that felt natural', 'We asked what kind of support would help this week and waited for a real answer.'],
    ['One question before advice', 'When my partner was upset I asked whether they wanted suggestions or someone to listen.'],
    ['How we repaired a difficult evening', 'After an argument we took a break and came back to explain what had hurt.'],
    ['An apology with a next step', 'I named the part I played and asked what we could do differently the next time plans fell through.'],
    ['Making room for a hard conversation', 'We picked a time, explained our worries in plain language and wrote down what we each understood.'],
  ],
  cooking: [
    ['Our dumpling assembly line', 'One of us rolled wrappers while the other folded the filling and heated the pan.'],
    ['One pot and two spoons', 'A simple soup became a date when we tasted together and swapped chopping duties.'],
    ['Tasting as we went', 'We picked a noodle recipe with a short shopping list and adjusted the sauce together.'],
    ['An evening of homemade pizzas', 'We set out dough and toppings, then invented a small pizza for the other person to try.'],
    ['We finally made breakfast together', 'One person kept the pancakes warm while the other experimented with fruit and syrup.'],
    ['A budget trip through the spice aisle', 'We chose three spices and turned pantry ingredients into two curries to compare over dinner.'],
  ],
  quality_time: [
    ['A low-pressure reading date', 'We read separate books at the same cafe and shared a passage when we felt like talking.'],
    ['Our quiet hour', 'We made tea and put our phones away after dinner. Silence felt comfortable after a while.'],
    ['A quiet museum morning', 'We picked one gallery and let each other linger without planning the entire visit.'],
    ['Two seats by the window', 'We sketched the street in companionable silence before showing each other our notebooks.'],
    ['A cinema date for introverts', 'We watched a matinee and took a short walk afterwards to talk about our favourite scene.'],
    ['A tiny ritual on weekday nights', 'We set aside twenty minutes to sip tea and share one thing we had noticed that day.'],
  ],
  travel: [
    ['The weekend train plan', 'We agreed on one place to visit and left the rest of the trip open.'],
    ['Learning to travel with different budgets', 'We shared costs we could both afford and budgeted separately for extra activities.'],
    ['A trip with an afternoon off', 'We left time to explore separately and met again at the station for dinner.'],
    ['Small town with no itinerary', 'We booked a return bus and wandered between the market, hostel and town square.'],
    ['A day in a city we had never visited', 'We chose a railway ticket, a walking map and a single place to meet if we got separated.'],
    ['Packing for an overnight ferry', 'We compared cabin options and left time to find local food near the harbour.'],
  ],
  mutual_support: [
    ['We celebrated the small win', 'After a hard week we ordered dinner and celebrated the progress we could actually see.'],
    ['How we split a hard week', 'We made a short chore list and offered to take over when the other person ran out of energy.'],
    ['Helping on interview day', 'My partner offered a practice question and left me time to prepare on my own.'],
    ['Offering help that was welcome', 'We asked which errands would make recovery easier and gave the other person room to say no.'],
    ['The first evening after bad news', 'I brought groceries and sat nearby while they figured out what they needed.'],
    ['Showing up for a nervous friend', 'We rehearsed the opening lines together and checked in after the presentation.'],
  ],
  independent_interests: [
    ['Separate hobbies, shared weekends', 'We kept two regular activities of our own and chose one day to catch up together.'],
    ['Why we stopped sharing every hobby', 'We let each other pick classes without guilt and asked about the things we learned afterwards.'],
    ['Making time for a solo project', 'I cleared the desk so my partner could paint while I went to choir practice.'],
    ['We took separate classes', 'One of us signed up for pottery and the other joined a book club. Both brought stories home.'],
    ['A calendar with blank spaces', 'We left a free evening for personal plans and protected the time we had already set aside together.'],
    ['A gallery opening and a dance recital', 'We encouraged each other to join different creative groups and visited the events when invited.'],
  ],
};

export function fixturePosts(now = Date.now()) {
  return Object.entries(groups).flatMap(([topic, entries], group) => entries.map(([title, body], i) => ({
    id: fixtureId(100 + group * 10 + i), authorId: fixtureId(20 + group % 5),
    postType: i % 3 === 0 ? 'relationship_story' : i % 3 === 1 ? 'single' : 'dating',
    title, body, topics: [topic], split: ['development','validation','held-out'][Math.floor(i / 2)],
    publishedAt: new Date(now - ((group * 17 + i * 13) % 29 + 1) * 86_400_000),
  })));
}
