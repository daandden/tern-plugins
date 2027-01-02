import type { Case, Question } from "./cases";

const ask = (id: string, text: string, answer: string, ...accept: string[]): Question => ({
	id, about: id.startsWith("T") ? "text" : id.startsWith("E") ? "edge" : "color", ask: text, answer, ...(accept.length > 0 && { accept }),
});

/** CC0 photos from Wikimedia Commons. The answers were read from the original files, which show each crop 2.4 to 3.1 times as wide as the test image. */
export const photoCases: Case[] = [
	{
		id: "photo-1", kind: "photo",
		source: {
			type: "photo", license: "CC0", sha256: "9d2b872a2aec2f5cc7742361ce421ccc2bc307f1f55d12b614dfa7da837b3b67",
			url: "https://upload.wikimedia.org/wikipedia/commons/3/32/WebDesignBooks.JPG", crop: { left: 0, top: 100, width: 4928, height: 3080 },
		},
		questions: [
			ask("T1", "A book wrapped in plastic on the shelf above the label App Development has a round orange sticker with a value in dollars. Which number is on it?", "195", "$195"),
			ask("T2", "Which edition does the purple spine of PHP and MySQL Web Development name?", "Fourth Edition", "Fourth", "4th", "4th Edition", "4"),
			ask("T3", "What does the yellow shelf label directly below the label App Development say?", "Games Programming"),
			ask("T4", "The cover of C++ Primer Plus has a dark round badge that says New ... Coverage. What stands between New and Coverage?", "C++11"),
			ask("E1", "On the top shelf, directly to the right of the purple spine Learning Java, how many narrow blue jQuery Beginner's Guide spines stand side by side?", "2", "two"),
			ask("E2", "On the top shelf, how many teal spines with the title HTML5 and CSS3 stand side by side?", "3", "three"),
			ask("C1", "On the blue spine Remote Desktop Services Resource Kit, which words are printed in orange or yellow?", "Resource Kit"),
			ask("C2", "On the white Oracle spine Java Programming above the label App Development, which word of the title is red?", "Java"),
		],
	},
	{
		id: "photo-2", kind: "photo",
		source: {
			type: "photo", license: "CC0", sha256: "e211f7b41f25bc30f10efbf34d0765672901d9abeda6238ad62c59ec77481032",
			url: "https://upload.wikimedia.org/wikipedia/commons/0/00/Crackers_trader_Joe%27s_grocery_store_United_States.jpg", crop: { left: 0, top: 290, width: 4608, height: 2880 },
		},
		questions: [
			ask("T1", "What is the price on the sign for Multigrain Flaxseed Water Crackers?", "1.39", "$1.39"),
			ask("T2", "The small handwriting on the sign for Classic Original Water Crackers says: a nice simple base for ... Which two words end the sentence?", "tasty toppings"),
			ask("T3", "How many grams is the net weight printed on the boxes of Classic Original Water Crackers?", "125", "125 g", "125 grams"),
			ask("T4", "On the topmost yellow box of Raisin Rosemary Crisps, directly below the word CRISPS, a nine-digit number is stamped to the right of the best-before date. Which number?", "112919401"),
			ask("E1", "On the sign for Classic Original Water Crackers, how many lines does the small handwriting to the left of the price have?", "3", "three"),
			ask("E2", "How many boxes high is the stack of wide Classic Original boxes whose right part stands directly above the sign for Classic Original Water Crackers?", "6", "six"),
			ask("C1", "On the price signs, a very thin line runs between the black frame and the white area. What color is it?", "red", "pink", "light red", "reddish", "salmon"),
			ask("C2", "On the Classic Original boxes, what color are the strips that lie across the black topping of the front cracker, apart from green?", "yellow", "golden yellow", "gold"),
		],
	},
	{
		id: "photo-3", kind: "photo",
		source: {
			type: "photo", license: "CC0", sha256: "a6009b5623703188aa42a3cb1c2747e2de5c80ae99e349cb3e1319aefdad0fba",
			url: "https://upload.wikimedia.org/wikipedia/commons/3/36/Cockpit_seen_at_the_Internationales_Luftfahrtmuseum_Manfred_Pflumm%2C_pic1.JPG", crop: { left: 420, top: 600, width: 3840, height: 2400 },
		},
		questions: [
			ask("T1", "A black plate below the instruments gives a speed limit. How many knots?", "500", "500 knots"),
			ask("T2", "Which words are printed in small letters below the large compass dial in the middle?", "Position & Homing Indicator", "Position and Homing Indicator"),
			ask("T3", "Which four-digit number shows in the small window at the right of the ALT dial, next to the 3?", "1037"),
			ask("T4", "Which three digits show in the window in the lower half of the large compass dial in the middle?", "035"),
			ask("E1", "How many red marks are on the rim of the TEMP gauge that reads in degrees C x 100?", "3", "three"),
			ask("E2", "How many red marks are on the rim of the PERCENT RPM gauge?", "2", "two"),
			ask("C1", "What color is the arc between 6 and 10 on the rim of the TEMP gauge that reads in degrees C x 100?", "yellow"),
			ask("C2", "What color are the letters of the word OFF on the small flag in the attitude indicator?", "red", "orange", "red-orange", "orange-red"),
		],
	},
];
