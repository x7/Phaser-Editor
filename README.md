# Phaser Scene Editor

A visual scene editor for Phaser 3 that runs in your browser. You lay out scenes with the mouse, set properties in an inspector, and it writes plain Phaser scene classes you can keep working on in your own code editor.

The layout follows Phaser Editor: a toolbar on top, Outline and Files on the left, the scene in the middle, Inspector and Blocks on the right. This is an independent project and isn't affiliated with the official Phaser Editor.

## What you need

Node.js 20.19 or newer. There's nothing to install from npm, Phaser itself is already included.

## Getting started

```
git clone https://github.com/x7/Phaser-Editor.git
cd Phaser-Editor
npm start
```

That starts a small local server on port 8090 and opens the projects page in your browser. If it doesn't open by itself, go to http://127.0.0.1:8090/

To use another port, run `node server.js --port 3000`.

## Making a project

Click **New project** and pick a starting point:

* **Empty** gives you one blank scene at whatever size you choose
* **Title screen** has a menu with a Play button that starts a level
* **Platformer** comes with Arcade physics, ledges, coins and a player you move with the arrow keys
* **Point & click** has two rooms joined by doors
* **Mobile menu** is a portrait menu sized for phones
* **Pixel art** is a small 320×180 scene with crisp scaling

Every project is a folder inside `projects/`, next to the editor. Each scene is saved as its own `.scene` file in the project's `scenes` folder, the same way Phaser Editor does it, and the Files panel opens them as tabs. Right click a scene and pick **Duplicate** to copy it, objects, size, background and your own code included, as `LevelCopy`.

The editor keeps an eye on the project folder while it's open. Copy a `.scene` from another project into `scenes`, drop images or atlases into `assets`, or add your own `.js` files anywhere in `export` and they show up within a second or two. Delete them and they disappear. A `.scene` file remembers its size and background, so copying one between projects keeps it the way it was. Every saved `.scene` also ends with a `meta` block naming the app, its version and the repo, like the one Atlas Packer puts in its atlas files.

Scenes made in the real Phaser Editor can be brought over the same way. Copy the atlases and images the scene uses into `assets` first, then drop its `.scene` file into `scenes`. The editor converts it on the spot (images, sprites, arcade sprites, tile sprites, nine slices, rectangles, ellipses, text and bitmap text, with containers flattened, keeping each scene's key, fill tints, text shadows and backgrounds, bold and italic text, word wrap, letter spacing, fixed text sizes, padding, max lines and resolution, bitmap text tints and alignment, arcade body sizes, offsets, circle bodies, velocity, acceleration, drag, gravity, angular velocity, acceleration and drag, mass, immovable and pushable, scroll factors, blend modes and corner alpha) and keeps the untouched original next to it as `.scene.original`. Right click a converted scene and pick **Reimport from Phaser Editor** to convert that original again, which picks up anything the importer has learned since. It replaces the scene's objects, and Undo brings your version back. Objects the game keeps invisible, like the 0.001 alpha rectangles cpps uses as hit areas, are hidden in the scene view just like hidden objects, but stay in the Outline so you can still select and edit them.

## Using the editor

Pick a tool from the toolbar and click or drag in the scene:

* **Select** `V` clicks and drags objects, scales them from the corners and rotates them with the knob on top
* **Move** `W` drags objects along red and green axis arrows, and dragging empty space moves the view around
* **Pan** `H` only moves the view
* **Rect** `R`, **Ellipse** `E` and **Text** `T` add shapes and text. A new text opens ready for typing right on the canvas, Enter or a click elsewhere finishes it, Shift+Enter starts a new line, and double clicking a text later edits it the same way
* **Zone** `Z` adds an invisible click area, handy for doors and buttons
* **Point** `P` adds a spawn point your code can read

Holding Space or the middle mouse button also moves the view with any tool, and the mouse wheel zooms.

Click empty space inside the scene and the Inspector shows the scene itself: its class name, size, background colour and whether the game starts there. The **Key** is the name `this.scene.start()` uses. Leave it empty and it's the class name, or give it its own like Phaser Editor does (`Beach` with the key `BeachScene`). Click an object and it shows that object's position, size, colours, text style, physics body and so on. Drag a field's label left or right to scrub the number. Text has **Line spacing** next to Wrap for extra room between lines, and **Letter spacing** for extra room between letters, which Phaser Editor bitmap text keeps when you import it. Both show in the scene view, thumbnails and the generated code. **Fixed size** gives the text a box of its own, like Phaser Editor's fixed width and height: Align then lines it up inside that box, which is handy for button labels, and anything outside it is cut off. Leave a side at 0 to size it to the text. **Padding** adds room around the text inside its box, **Max lines** cuts it off after that many lines, and **Resolution** renders it sharper, which helps text that's scaled up or seen zoomed in (0 uses the game's default). Images and text have a small **Set origin** grid under Origin that moves the origin to a corner, an edge or the centre while the object stays where it is. **Scroll** in the Transform section is the object's scroll factor: 0 keeps it fixed on screen like a HUD when the camera moves, and values between 0 and 1 make parallax layers. Rectangles and ellipses have a **stroke alpha** next to the stroke width, for see-through outlines. With Arcade physics on, a body has **Body size** and **Body offset** like Phaser Editor's, so the hit box can be smaller than the image or sit somewhere else on it. Leave the size at 0 to use the whole image. Set **Shape** to **Circle** for a round body, like a ball or a coin, that collides by its curve instead of its corners. Its **Radius** works the same way: 0 makes it half as wide as the object. A dynamic body also has **Velocity**, **Acceleration**, **Drag** and **Body gravity**, each with an X and a Y, so it can start moving, speed up, slow down or fall faster or slower than the rest of the world without writing any code. **Spin**, **Spin accel** and **Spin drag** do the same for turning, in degrees per second, so a body can start rotating, spin up or wind down. Tick **Immovable** for a body that other bodies bump into but can't move, like a moving platform, or untick **Can be pushed** for one that stops anything running into it without being shoved itself. **Mass** sets how hard it is to push, so a heavy body slows down whatever runs into it more than a light one does.

The Outline lists everything in the scene. Drag rows to change the order, double click to rename, and use the eye and lock icons to hide or lock objects. Right click an image and pick **Select same texture** to grab every object using that image or atlas frame. Hidden objects disappear from the scene view completely but stay in the Outline.

**Lists** group objects into an array in your code, the way Phaser Editor does. Select some objects, click **+ New** in the Lists section of the Inspector and name it `coins`, and the scene gets a `this.coins` field holding all of them, which is handy for colliders and loops. Tick or untick a list to add or remove the selection. Click empty space to see every list in the scene, where you can rename, select or delete them, and set each one's scope like an object's: Class or Public make it a field, Local keeps it as a `const` inside `editorCreate`.

Any image can become a **tile sprite**, Phaser Editor's TileSprite: tick **Repeat** in the Texture section and the texture repeats to fill its size instead of stretching, which is handy for floors, walls and scrolling backgrounds. The corner handles then change its width and height, and **Tile offset** and **Tile scale** move and resize the pattern inside it.

Tick **Slice** instead and the image becomes a **nine slice**, Phaser Editor's NineSlice: it stretches to any size while its corners keep their shape, the usual way to make buttons, panels and dialog boxes from one small image. **Left / right** and **Top / bottom** set how many pixels of each edge stay unstretched. With top and bottom at 0 it's a three slice that only stretches sideways.

Tick **Tint fill** under Tint and the image is painted in the tint colour as a solid shape, Phaser's `setTintFill`, handy for colour swatches and flash effects.

Text can have a **shadow**: tick **Fill**, **Outline** or both next to Shadow in the Text section, then set its offset, blur and colour. Phaser doesn't make the text bigger for its shadow, so a big offset gets cut off at the edges. Tick **Fill** next to **Background** and the text gets a solid colour behind it, covering its padding and fixed size too, which is an easy way to make labels and tags.

Images, tile sprites and text also have **Alpha top** and **Alpha bottom** under Alpha, one value per corner like Phaser Editor's, so an object can fade from one side to the other. A corner you leave alone follows Alpha, and **Reset** puts them all back. Phaser only draws corner alpha with the WebGL renderer, the Canvas renderer uses the plain alpha.

**Blend** under Visibility changes how an object mixes with what's behind it, like Phaser Editor's blend mode: **Add** brightens for glows and light beams, **Multiply** darkens for shadows, **Screen** lightens softly and **Erase** cuts a hole through everything under it. Phaser only draws the other modes with the Canvas renderer, so a scene imported with one of them shows it as canvas only.

With two or more objects selected, the **Align** buttons line them up with each other. With just one, **Align to scene** snaps it to the scene's edges or centre. With three or more, the **Distribute** buttons under them space the objects out with equal gaps, keeping the outer two where they are.

The **Data** section stores your own values on an object, like `hp` = `3` or `door` = `kitchen`. They're set with `setData` in the generated code, so your game reads them back with `getData('hp')`. Numbers and `true`/`false` stay numbers and booleans, anything else is a string.

Interactions let objects react to the mouse without writing code. Pick a trigger (mouse enters, leaves, presses or clicks), then an action (show, hide, toggle, go to another scene, open a scene on top of this one, close this scene, open a link or log a message). Open on top and close are handy for catalogs and popups: the room keeps running underneath, and a close button in the popup scene stops just that scene.

## Images and atlases

Click **+** on the Blocks panel, or drop files onto it, to add images to the project. Then drag them into the scene.

Texture atlases work too. Add the atlas `.json` together with its `.png` pages. Phaser 3 multiatlas files and TexturePacker JSON Hash or JSON Array files are all supported. Every frame shows up in Blocks, ready to drag in, and the Inspector lets you switch an image to another atlas or frame.

## Your code

Saving (`Ctrl+S`) writes the game into the project's `export` folder. Autosave does the same every 30 seconds, and you can change that in Settings. The first save creates the files and every save after that updates them:

```
projects/mygame/export/
  index.html          loads Phaser, the scenes and main.js
  main.js             the game config
  scenes/Level.js     one Phaser.Scene class per scene
  assets/             your images and atlases
  lib/phaser.min.js
```

You can see these files in the **code** section of the Files panel. Click one and it opens in a tab next to your scenes, in the same editor VS Code uses: line numbers, bracket colours, a minimap, and autocomplete that knows the whole Phaser API (type `this.add.` and it lists everything you can add). Changes are written to disk as you type, and if you edit the file somewhere else the tab picks that up too. The editor and the Phaser types load from a CDN, so they need an internet connection; without one you get a simpler editor.

Each scene class has two marked areas that belong to you, between `START-USER-CODE` and `END-USER-CODE`, plus a smaller one in the constructor. Anything you write there is kept every time the file is regenerated. Everything else is rewritten from the editor. Objects set to Class or Public scope become fields like `this.player`, and spawn points are available as `this.points.name`. A name Phaser already uses on the scene, like `time`, `sound` or `input`, gets an underscore (`this.time_`) so it doesn't replace the scene's own. A scene named after something the browser already has, like `Image` or `Map`, gets `Scene` on the end of its class (`ImageScene`) for the same reason.

**Play** (`Ctrl+Enter`) saves and opens the current scene in a new tab. To put the game online, upload the `export` folder to any static host.

The generated scenes run on both Phaser 3 and Phaser 4. The export comes with Phaser 3.90 in `lib/phaser.min.js`; for Phaser 4, swap that file for a Phaser 4 build or load the scene classes in your own Phaser 4 game.

Game wide settings such as the game size, scale mode, pixel art, Arcade physics and gravity, and whether the code uses script tags or ES modules are under **Project settings** (the sliders icon in the toolbar).

## Handy shortcuts

* `Ctrl+S` saves and updates the code
* `Ctrl+Enter` plays the current scene
* `Ctrl+K` finds any command
* `Ctrl+Z` and `Ctrl+Shift+Z` undo and redo
* `Ctrl+D` duplicates
* Arrow keys nudge by 1 pixel, hold Shift for more
* `F` fits the scene in the view and `G` shows the grid
* `?` lists every shortcut

## Settings

The **Settings** tab on the projects page holds your editor preferences: dark or light theme (there's also a quick switch in the top bar), accent colour, text size, the scene background grid, mouse wheel behaviour, autosave and more. They're saved in your browser and apply to every project.

## How the code is laid out

`server.js` is the local server. It stores projects on disk and builds the `export` folder.

`compiler.js` turns a scene into a Phaser scene class, `templates.js` holds the starter projects and `atlases.js` reads texture atlas files.

Everything that runs in the browser lives in `public`: `editor.html` with `js/editor.js` for the editor, `index.html` with `js/home.js` for the projects page, `js/viewport.js` for the scene view, and `js/inspector.js`, `js/outline.js` and `js/prefs.js` for the panels and settings.
