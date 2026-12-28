/* Aufzählung der Animationen im Array **/

const AnimateCSSIn = [
	// Aufmerksamkeitseffekte
	"bounce",
	"flash",
	"pulse",
	"rubberBand",
	"shakeX",
	"shakeY",
	"headShake",
	"swing",
	"tada",
	"wobble",
	"jello",
	"heartBeat",
	// Eintritte von hinten
	"backInDown",
	"backInLeft",
	"backInRight",
	"backInUp",
	// Hüpfende Eintritte
	"bounceIn",
	"bounceInDown",
	"bounceInLeft",
	"bounceInRight",
	"bounceInUp",
	// Einblendende Eintritte
	"fadeIn",
	"fadeInDown",
	"fadeInDownBig",
	"fadeInLeft",
	"fadeInLeftBig",
	"fadeInRight",
	"fadeInRightBig",
	"fadeInUp",
	"fadeInUpBig",
	"fadeInTopLeft",
	"fadeInTopRight",
	"fadeInBottomLeft",
	"fadeInBottomRight",
	// Klapp-Effekte
	"flip",
	"flipInX",
	"flipInY",
	// Lichtgeschwindigkeit
	"lightSpeedInRight",
	"lightSpeedInLeft",
	// Drehende Eintritte
	"rotateIn",
	"rotateInDownLeft",
	"rotateInDownRight",
	"rotateInUpLeft",
	"rotateInUpRight",
	// Spezialeffekte
	"jackInTheBox",
	"rollIn",
	// Zoomende Eintritte
	"zoomIn",
	"zoomInDown",
	"zoomInLeft",
	"zoomInRight",
	"zoomInUp",
	// Gleitende Eintritte
	"slideInDown",
	"slideInLeft",
	"slideInRight",
	"slideInUp"
];

const AnimateCSSOut = [
	// Austritte nach hinten
	"backOutDown",
	"backOutLeft",
	"backOutRight",
	"backOutUp",
	// Hüpfende Austritte
	"bounceOut",
	"bounceOutDown",
	"bounceOutLeft",
	"bounceOutRight",
	"bounceOutUp",
	// Ausblendende Austritte
	"fadeOut",
	"fadeOutDown",
	"fadeOutDownBig",
	"fadeOutLeft",
	"fadeOutLeftBig",
	"fadeOutRight",
	"fadeOutRightBig",
	"fadeOutUp",
	"fadeOutUpBig",
	"fadeOutTopLeft",
	"fadeOutTopRight",
	"fadeOutBottomRight",
	"fadeOutBottomLeft",
	// Klapp-Effekte
	"flipOutX",
	"flipOutY",
	// Lichtgeschwindigkeit
	"lightSpeedOutRight",
	"lightSpeedOutLeft",
	// Drehende Austritte
	"rotateOut",
	"rotateOutDownLeft",
	"rotateOutDownRight",
	"rotateOutUpLeft",
	"rotateOutUpRight",
	// Spezialeffekte
	"hinge",
	"rollOut",
	// Zoomende Austritte
	"zoomOut",
	"zoomOutDown",
	"zoomOutLeft",
	"zoomOutRight",
	"zoomOutUp",
	// Gleitende Austritte
	"slideOutDown",
	"slideOutLeft",
	"slideOutRight",
	"slideOutUp"
];

/**
 * Erzeugt eine Animation mit Animate CSS
 * @param {string} [element] zu animierendes div-Element.
 * @param {string} [animation] Animationsname.
 * @param {number} [animationTime] Animationsdauer.
 */
const addAnimateCSS = (element, animation, animationTime) => {
	const animationName = `animate__${animation}`;
	const node = document.getElementById(element);
	if (!node) {
		// Animation nicht ausführen: div wurde nicht gefunden
		Log.warn("node not found for adding", element);
		return;
	}
	node.style.setProperty("--animate-duration", `${animationTime}s`);
	node.classList.add("animate__animated", animationName);
};

/**
 * Entfernt eine Animation mit Animate CSS
 * @param {string} [element] zu animierendes div-Element.
 * @param {string} [animation] Animationsname.
 */
const removeAnimateCSS = (element, animation) => {
	const animationName = `animate__${animation}`;
	const node = document.getElementById(element);
	if (!node) {
		// Animation nicht ausführen: div wurde nicht gefunden
		Log.warn("node not found for removing", element);
		return;
	}
	node.classList.remove("animate__animated", animationName);
	node.style.removeProperty("--animate-duration");
};

export {
	AnimateCSSIn,
	AnimateCSSOut,
	addAnimateCSS,
	removeAnimateCSS
};
